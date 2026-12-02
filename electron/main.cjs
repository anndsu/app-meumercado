const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const https = require('https');
const http = require('http');
const { spawn } = require('child_process');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 390,
    minHeight: 640,
    title: 'Meu Mercado — Nutrição & Despensa',
    icon: path.join(__dirname, '..', 'dist', 'icons', 'icon-512.png'),
    backgroundColor: '#F8EDE2',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs')
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

function downloadFileWithRedirects(url, destPath, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    if (redirectsLeft <= 0) return reject(new Error('Too many redirects'));

    const client = url.startsWith('https') ? https : http;
    const req = client.get(
      url,
      { headers: { 'User-Agent': 'Meu-Mercado-Updater' } },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve(
            downloadFileWithRedirects(res.headers.location, destPath, onProgress, redirectsLeft - 1)
          );
        }

        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }

        const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
        let downloaded = 0;
        const fileStream = fs.createWriteStream(destPath);

        res.on('data', (chunk) => {
          downloaded += chunk.length;
          if (totalBytes > 0 && onProgress) {
            onProgress(Math.min(100, Math.round((downloaded / totalBytes) * 100)));
          }
        });

        res.pipe(fileStream);

        fileStream.on('finish', () => {
          fileStream.close(() => resolve(destPath));
        });

        fileStream.on('error', (err) => {
          fs.unlink(destPath, () => {});
          reject(err);
        });
      }
    );

    req.on('error', reject);
  });
}

ipcMain.handle('updater:download-and-install', async (_event, url) => {
  try {
    const tempDir = os.tmpdir();
    const downloadedExe = path.join(tempDir, `Meu-Mercado-update-${Date.now()}.exe`);

    await downloadFileWithRedirects(url, downloadedExe, (percent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('updater:progress', { percent });
      }
    });

    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;

    if (portableExe && fs.existsSync(portableExe)) {
      const batPath = path.join(tempDir, `meu-mercado-swap-${Date.now()}.bat`);
      const batContent = [
        '@echo off',
        'timeout /t 2 /nobreak > nul',
        `copy /y "${downloadedExe}" "${portableExe}" > nul`,
        `start "" "${portableExe}"`,
        `del "${downloadedExe}" > nul 2>&1`,
        'del "%~f0" > nul 2>&1'
      ].join('\r\n');

      fs.writeFileSync(batPath, batContent, 'utf8');

      const child = spawn('cmd.exe', ['/c', batPath], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();

      app.quit();
      return { ok: true, restarting: true };
    }

    // Fallback se não estiver rodando como portable .exe
    await shell.openPath(downloadedExe);
    return { ok: true, restarting: false };
  } catch (err) {
    console.error('Erro ao atualizar:', err);
    return { ok: false, error: err.message };
  }
});

app.whenReady().then(() => {
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
