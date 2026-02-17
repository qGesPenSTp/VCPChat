const { ipcMain } = require('electron');
const TTSManager = require('../TTSManager');
const path = require('path');

let ttsManager = null;
let internalMainWindow = null;
let initialized = false;

function initialize(mainWindow, appDataPath) {
    if (!mainWindow) {
        console.error("[TTS Handlers] Needs the main window to initialize.");
        return;
    }

    if (initialized) {
        console.log("[TTS Handlers] Already initialized, skipping duplicate registration.");
        return;
    }
    
    // Determine AppData path if not provided (fallback logic similar to main.js)
    const projectRoot = path.join(__dirname, '..', '..');
    const finalAppDataPath = appDataPath || path.join(projectRoot, 'AppData');

    internalMainWindow = mainWindow;
    ttsManager = new TTSManager(finalAppDataPath);
    
    // Inject the stop signal sender to the manager so it can notify the renderer
    ttsManager.sendStopSignal = sendStopSignal;
    
    // --- Legacy Sovits IPC Handlers (Backward Compatibility) ---
    
    ipcMain.handle('sovits-get-models', async (event, forceRefresh) => {
        console.log(`[IPC] sovits-get-models called (forceRefresh: ${forceRefresh})`);
        if (!ttsManager) return null;
        return await ttsManager.getModels('sovits', forceRefresh);
    });

    ipcMain.on('sovits-speak', (event, options) => {
        if (ttsManager && ttsManager.logger) {
            ttsManager.logger.debug('IPC', `Received legacy 'sovits-speak' for msgId: ${options.msgId}`);
        }
        if (!ttsManager) return;
        ttsManager.stop();
        const newOptions = { ...options, provider: options.provider || 'sovits' };
        ttsManager.speak(newOptions, event.sender);
    });

    ipcMain.on('sovits-stop', () => {
        if (ttsManager && ttsManager.logger) {
            ttsManager.logger.info('IPC', `Received legacy 'sovits-stop'`);
        }
        if (ttsManager) ttsManager.stop();
        sendStopSignal();
    });

    // --- New Generic TTS IPC Handlers ---

    ipcMain.handle('tts-get-models', async (event, provider, forceRefresh) => {
        if (ttsManager && ttsManager.logger) {
            ttsManager.logger.debug('IPC', `Requesting models for provider: ${provider}`);
        }
        if (!ttsManager) return {};
        return await ttsManager.getModels(provider, forceRefresh);
    });

    ipcMain.on('tts-speak', (event, options) => {
        if (ttsManager && ttsManager.logger) {
            ttsManager.logger.info('IPC', `Received 'tts-speak' for provider: ${options.provider}, msgId: ${options.msgId}`);
        }
        if (!ttsManager) return;
        ttsManager.stop();
        ttsManager.speak(options, event.sender);
    });

    ipcMain.on('tts-stop', () => {
        if (ttsManager && ttsManager.logger) {
            ttsManager.logger.info('IPC', `Received 'tts-stop'`);
        }
        if (ttsManager) ttsManager.stop();
        sendStopSignal();
    });
    
    // New: Update Provider Config (e.g. API Key)
    ipcMain.on('tts-update-config', (event, provider, config) => {
        if (ttsManager && ttsManager.logger) {
            ttsManager.logger.info('IPC', `Updating config for provider: ${provider}`);
        }
        if (ttsManager) {
            ttsManager.updateProviderConfig(provider, config);
        }
    });

    initialized = true;
    console.log('[TTS Handlers] Initialized with TTSManager.');
}

function sendStopSignal() {
    if (internalMainWindow && !internalMainWindow.isDestroyed()) {
        console.log("[TTS Handlers] Sending 'stop-tts-audio' to renderer.");
        internalMainWindow.webContents.send('stop-tts-audio');
    }
}

module.exports = {
    initialize
};