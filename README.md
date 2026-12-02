# 🛒 Meu Mercado — Nutrição, Despensa & Orçamento

Aplicativo multiplataforma (**Windows `.exe`**, **Android `.apk`** e **PWA**) para controle inteligente de despensa, custo diário real com fator de cocção, orçamento mensal e comparação de preços na gôndola — com **sincronização em tempo real** entre PC e celular e **leitura de prints com IA**.

---

## ✨ Principais Funcionalidades

- **📊 Visão Geral & Orçamento Inteligente**
  - Cálculo de **custo diário real** e projeção mensal baseado no consumo da casa.
  - **Saldo Disponível & Orçamento editável**: cada compra lançada já subtrai do saldo e gera recomendações automáticas (dias extras cobertos, alertas de limite e sugestão de reposição).
  - **Abatimento de consumo diário** (+1 dia de refeições) e alertas de itens críticos.

- **📦 Minha Despensa & Próxima Compra**
  - Rendimento líquido calculado automaticamente com **fator de cocção** (ex: frango 0.75x, arroz 2.5x).
  - Fluxo completo: **`🔴 Acabou`** → entra em **`🛒 Precisa Comprar`** → **Card de Previsão da Próxima Compra / Próximo Mês** (total estimado, peso e botão **`📋 Copiar`** para WhatsApp) → **`✅ Comprei`** repõe para 100%.
  - **Edição completa (`✏️`)** de nome, categoria, peso e preço de qualquer item.

- **⚖️ Regras & Nutrição**
  - Metas diárias editáveis por grupo nutricional (*Proteínas*, *Carboidratos* e *Mercearia*), com presets rápidos e fatores de cocção configuráveis.

- **🧮 Modo Gôndola + Radar Regional IA**
  - Comparador de preço real por quilo pronto no prato (descontando osso/pele/cocção).
  - **Preços na sua Região**: pesquisa os preços médios atuais na sua cidade (ex: *Osasco - SP*) para os itens que você costuma comprar na despensa.

- **📸 Leitor de Print com IA (Gemini Vision)**
  - Envie um print de pedido do **iFood, mercado ou cupom fiscal** (ou cole com **`Ctrl + V`** no PC) para extrair automaticamente nome, categoria, quantidade, gramas e valor de todos os itens de uma vez.

- **☁️ Sincronização PC ↔ Celular & Atualizações In-App**
  - **Offline-first**: funciona mesmo sem internet no mercado e sincroniza em tempo real via **Supabase** assim que conectar.
  - **Atualização automática dentro do app**: pop-up de nova versão disponível + botão *Buscar atualizações* no PC (download com barra de progresso e reinício automático) e no Android.

---

## 📥 Download (Windows & Android)

Baixe a versão mais recente na página de Releases:
👉 **[Releases — Meu Mercado](https://github.com/anndsu/app-meumercado/releases)**

- **Windows**: `Meu-Mercado.exe` (portátil, basta abrir)
- **Android**: `Meu-Mercado.apk` (assinatura fixa — atualiza por cima sem perder seus dados)

---

## ⚙️ Configuração Rápida (Nuvem & IA)

1. **Sincronização (Supabase gratuito)**:
   - Execute o script [supabase-setup.sql](./supabase-setup.sql) no **SQL Editor** do seu projeto Supabase.
   - No app, clique no badge de status no topo e informe **Project URL**, **Publishable Key** e seu **Código da Casa** (use o mesmo no PC e no celular).
2. **Leitor de Print & Radar Regional (Gemini API gratuita)**:
   - Gere uma chave gratuita no [Google AI Studio](https://aistudio.google.com/apikey) e cole no modal **📸 Ler Print (IA)**.
3. **GitHub Secrets (opcional para builds pré-conectados)**:
   - Em *Settings → Secrets and variables → Actions*, cadastre `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SYNC_CODE` e `VITE_GEMINI_API_KEY`.

---

## 🛠️ Desenvolvimento Local

```bash
# Instalar dependências
npm install

# Rodar em modo desenvolvimento (Web/PWA)
npm run dev

# Gerar executável portátil do Windows (.exe)
npm run build:exe

# Sincronizar build web com o projeto Android (Capacitor)
npm run android:sync
```
