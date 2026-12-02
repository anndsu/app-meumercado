const GEMINI_KEY_STORAGE = 'meu_mercado_gemini_key_v1';

export function getGeminiApiKey() {
  const local = localStorage.getItem(GEMINI_KEY_STORAGE);
  if (local && local.trim()) return local.trim();
  const envKey = import.meta.env.VITE_GEMINI_API_KEY || '';
  return envKey.trim();
}

export function saveGeminiApiKey(key) {
  const clean = String(key || '').trim();
  if (clean) {
    localStorage.setItem(GEMINI_KEY_STORAGE, clean);
  } else {
    localStorage.removeItem(GEMINI_KEY_STORAGE);
  }
  return clean;
}

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const [meta, base64] = result.split(',');
      const mimeMatch = meta.match(/data:(.*?);base64/);
      resolve({
        mimeType: mimeMatch ? mimeMatch[1] : file.type || 'image/png',
        base64,
        dataUrl: result
      });
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function pickAvailableGeminiModel(key) {
  const candidates = ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite'];
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
    );
    if (res.ok) {
      const list = await res.json();
      const models = (list.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''));
      const flashModels = models.filter(
        (n) => n.includes('flash') && !n.includes('audio') && !n.includes('tts') && !n.includes('image')
      );
      if (flashModels.length > 0) {
        return [...new Set([...flashModels, ...candidates])];
      }
    }
  } catch {
    // usa fallback
  }
  return candidates;
}

export async function analyzeReceiptImage({ base64, mimeType, apiKey }) {
  const key = (apiKey || getGeminiApiKey()).trim();
  if (!key) {
    throw new Error('Cole sua Gemini API Key gratuita para analisar prints.');
  }

  const prompt = `Você é um assistente de compras de supermercado no Brasil.
Analise a imagem (pode ser print de pedido do iFood, carrinho de mercado, nota fiscal ou lista de compras) e extraia TODOS os itens alimentícios/mercado encontrados.

Para cada item, retorne um objeto JSON com:
- "nome": nome limpo do produto (ex: "Peito de Frango", "Nuggets de Frango", "Arroz Branco")
- "categoria": OBRIGATORIAMENTE uma destas 3 strings exatas: "Proteína", "Carboidrato" ou "Mercearia"
  * Proteína: carnes, frango, peixe, ovos, nuggets, linguiça, queijo, presunto, whey, etc.
  * Carboidrato: arroz, feijão, macarrão, pão, batata, tapioca, aveia, biscoito, farinha, etc.
  * Mercearia: café, azeite, óleo, temperos, molhos, bebidas, leite, frutas/verduras, limpeza, etc.
- "quantidade": número inteiro de unidades compradas (padrão 1 se não aparecer)
- "pesoUnitarioG": peso em GRAMAS de CADA unidade (ex: se diz "250g", coloque 250; se diz "1kg", coloque 1000; se diz "1L", coloque 1000; se não mencionar peso, estime um peso típico de embalagem de mercado em gramas, ex: 500 ou 1000)
- "valorTotal": preço TOTAL pago por esse item em reais (número decimal, ex: 24.90). Se houver preço unitário e quantidade > 1 e o print mostrar o subtotal, use o subtotal; se mostrar só o unitário, multiplique pela quantidade.

Retorne APENAS um JSON válido no formato:
{
  "itens": [
    {
      "nome": "string",
      "categoria": "Proteína",
      "quantidade": 1,
      "pesoUnitarioG": 500,
      "valorTotal": 19.9
    }
  ]
}`;

  const modelsToTry = await pickAvailableGeminiModel(key);
  let res = null;
  let lastErr = '';

  for (const modelName of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(key)}`;
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              {
                inline_data: {
                  mime_type: mimeType,
                  data: base64
                }
              }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: 'application/json'
        }
      })
    });

    if (res.ok) break;
    lastErr = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 403) {
      throw new Error('Gemini API Key inválida ou sem permissão. Verifique sua chave no Google AI Studio.');
    }
    if (res.status !== 404 && res.status !== 429 && res.status !== 503) {
      throw new Error(`Erro na IA (${res.status}): ${lastErr.slice(0, 120)}`);
    }
  }

  if (!res || !res.ok) {
    throw new Error(`Nenhum modelo Gemini disponível (${res?.status || 'erro'}): ${lastErr.slice(0, 120)}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!text) {
    throw new Error('A IA não retornou itens. Tente um print mais nítido.');
  }

  const cleanJson = text.replace(/```json|```/gi, '').trim();
  const parsed = JSON.parse(cleanJson);
  const rawList = Array.isArray(parsed) ? parsed : parsed.itens;

  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new Error('Nenhum item de mercado encontrado nesse print.');
  }

  const validCats = ['Proteína', 'Carboidrato', 'Mercearia'];
  return rawList.map((item) => ({
    nome: String(item.nome || 'Item').trim(),
    categoria: validCats.includes(item.categoria) ? item.categoria : 'Mercearia',
    quantidade: Math.max(1, parseInt(item.quantidade, 10) || 1),
    pesoUnitarioG: Math.max(1, Math.round(parseFloat(item.pesoUnitarioG) || 500)),
    valorTotal: Math.max(0, Number(parseFloat(item.valorTotal || 0).toFixed(2)))
  }));
}

export async function fetchRegionalPrices({ items, city = 'Osasco - SP', apiKey }) {
  const key = (apiKey || getGeminiApiKey()).trim();
  if (!key) {
    throw new Error('Configure sua Gemini API Key no botão "📸 Ler Print (IA)" primeiro.');
  }

  const listaTexto = items
    .slice(0, 12)
    .map(
      (i) =>
        `- ${i.nome} (${i.pesoBrutoInicial}g, último preço pago: R$ ${Number(i.valorPago || 0).toFixed(2)})`
    )
    .join('\n');

  const prompt = `Pesquise os preços médios ATUAIS de supermercado na região de ${city} (ex: Atacadão, Assaí, Carrefour, Sonda, Extra, mercados locais) para os produtos abaixo que o usuário costuma comprar:

${listaTexto}

Para cada produto, estime o preço médio atual para o MESMO peso/embalagem informado acima, e retorne APENAS um JSON válido (sem markdown) no formato:
{
  "atualizadoEm": "Dezembro/2026",
  "itens": [
    {
      "nome": "Nome do produto",
      "pesoG": 1000,
      "vocePagou": 19.9,
      "mediaRegiao": 21.5,
      "ondeMaisBarato": "Atacadão / Assaí"
    }
  ]
}`;

  const modelsToTry = await pickAvailableGeminiModel(key);
  let res = null;
  let lastErr = '';

  for (const modelName of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(key)}`;
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2 }
      })
    });

    if (res.ok) break;
    lastErr = await res.text().catch(() => '');
    if (res.status === 400 || res.status === 403) {
      throw new Error('Gemini API Key inválida ou sem permissão.');
    }
    if (res.status !== 404 && res.status !== 429 && res.status !== 503) {
      throw new Error(`Erro na consulta (${res.status}): ${lastErr.slice(0, 120)}`);
    }
  }

  if (!res || !res.ok) {
    throw new Error(`Serviço ocupado (${res?.status || 'erro'}). Tente novamente em alguns segundos.`);
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('\n');
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) {
    throw new Error('Não foi possível formatar a tabela de preços. Tente novamente.');
  }

  const parsed = JSON.parse(jsonMatch[0]);
  return {
    city,
    atualizadoEm: parsed.atualizadoEm || new Date().toLocaleDateString('pt-BR'),
    itens: Array.isArray(parsed.itens) ? parsed.itens : []
  };
}
