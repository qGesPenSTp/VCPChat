const BaseTTSProvider = require('./BaseTTSProvider');
const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

class FishAudioTTSProvider extends BaseTTSProvider {
    constructor(config) {
        super(config);
        this.appDataPath = config.appDataPath || path.join(__dirname, '..', '..', 'AppData');
        this.cacheDir = path.join(this.appDataPath, 'tts_cache');
        this.modelsCachePath = path.join(this.appDataPath, 'fish_models.json');
        this.apiKey = config.apiKey || '';
        this.apiUrl = config.apiUrl || 'https://api.fish.audio/v1/tts';
        this.initCacheDir();
    }

    async initCacheDir() {
        try { await fs.mkdir(this.cacheDir, { recursive: true }); } catch (error) {}
    }

    async getModels(forceRefresh = false) {
        const logger = this.config.logger;
        const apiKey = this.apiKey;
        
        if (!apiKey) {
            if (logger) logger.warn('FishAudio', 'API Key missing, cannot fetch custom models from upstream.');
            return this._getFallbackModels();
        }

        if (!forceRefresh) {
            try {
                const cachedModels = await fs.readFile(this.modelsCachePath, 'utf-8');
                if (logger) logger.debug('FishAudio', 'Returning cached models from local file.');
                return JSON.parse(cachedModels);
            } catch (error) {}
        }

        try {
            if (logger) logger.info('FishAudio', 'Fetching custom voices from Fish Audio upstream...');
            const response = await axios.get('https://api.fish.audio/v1/model', {
                headers: { 'Authorization': `Bearer ${apiKey}` },
                params: { page_size: 100, visibility: 'private' } // Fetch private/custom models
            });
            
            const voices = {};
            if (response.data && Array.isArray(response.data.items)) {
                response.data.items.forEach(v => {
                    voices[v._id] = v.title || v.name || v._id;
                });
                
                // Also fetch public recommended if count is low
                if (response.data.items.length < 10) {
                    const pubResponse = await axios.get('https://api.fish.audio/v1/model', {
                        headers: { 'Authorization': `Bearer ${apiKey}` },
                        params: { page_size: 20, visibility: 'public' }
                    });
                    if (pubResponse.data && Array.isArray(pubResponse.data.items)) {
                        pubResponse.data.items.forEach(v => {
                            voices[v._id] = `[Public] ${v.title || v.name || v._id}`;
                        });
                    }
                }

                await fs.writeFile(this.modelsCachePath, JSON.stringify(voices, null, 2));
                if (logger) logger.info('FishAudio', `Successfully fetched and cached ${Object.keys(voices).length} models.`);
                return voices;
            }
        } catch (error) {
            if (logger) logger.error('FishAudio', `Upstream fetch failed: ${error.message}`, {
                status: error.response?.status,
                data: error.response?.data ? Buffer.from(error.response.data).toString() : null
            });
        }
        
        return this._getFallbackModels();
    }

    _getFallbackModels() {
        return { 
            "df526c4d6daa49b4a34f68ace7abd169": "默认音色 (旗舰 S1)",
            "8ef4a238714b45718ce04243307c57a7": "Energetic Male (推荐)"
        };
    }

    async generateAudio(text, voice, speed = 1.0, options = {}) {
        const logger = this.config.logger;
        const taskContext = `${options.msgId || 'unknown'}:${options.traceId || '-'}`;
        
        const apiKey = options.apiKey || this.apiKey;
        const apiUrl = this.apiUrl || 'https://api.fish.audio/v1/tts';
        
        if (!apiKey) {
            if (logger) logger.error(taskContext, '[FishAudio] API Key missing. Aborting.');
            return null;
        }

        // --- Robust parameter extraction ---
        const volume = options.ttsVolume !== undefined ? options.ttsVolume : (options.volume || 0);
        const temperature = options.ttsTemperature !== undefined ? options.ttsTemperature : (options.temperature || 0.7);
        const topP = options.ttsTopP !== undefined ? options.ttsTopP : (options.top_p || 0.7);
        const model = options.ttsModel || (options.model || 's1');

        const cacheParams = text + voice + speed + volume + temperature + topP + model;
        const cacheKey = crypto.createHash('md5').update(cacheParams + 'fish_v5_rest').digest('hex');
        const cacheFilePath = path.join(this.cacheDir, `${cacheKey}.mp3`);

        try {
            const cachedAudio = await fs.readFile(cacheFilePath);
            if (logger) logger.debug(taskContext, `[FishAudio] Cache HIT. Key: ${cacheKey}`);
            return cachedAudio;
        } catch (error) {}

        if (logger) logger.debug(taskContext, `[FishAudio] Cache MISS. Fetching from API...`);

        const payload = {
            text: text,
            reference_id: (voice && voice !== 'default' && voice !== '') ? voice : "df526c4d6daa49b4a34f68ace7abd169",
            format: 'mp3',
            prosody: {
                speed: parseFloat(speed),
                volume: parseFloat(volume)
            },
            normalize: true,
            latency: "normal",
            temperature: parseFloat(temperature),
            top_p: parseFloat(topP)
        };

        if (logger) logger.trace(taskContext, `[FishAudio] API Request`, { 
            url: apiUrl, 
            model,
            payload: { ...payload, text: payload.text.substring(0, 50) + '...' } 
        });

        try {
            const startTime = Date.now();
            const response = await axios.post(apiUrl, payload, {
                headers: { 
                    'Authorization': `Bearer ${apiKey}`, 
                    'Content-Type': 'application/json',
                    'model': model
                },
                responseType: 'arraybuffer',
                timeout: 30000
            });

            const duration = Date.now() - startTime;

            if (response.data && response.data.byteLength > 200) {
                if (logger) logger.info(taskContext, `[FishAudio] API Success. Latency: ${duration}ms, Size: ${response.data.byteLength} bytes`);
                const buffer = Buffer.from(response.data);
                await fs.writeFile(cacheFilePath, buffer);
                return buffer;
            } else {
                if (logger) logger.warn(taskContext, `[FishAudio] API returned unusually small or empty buffer (${response.data?.byteLength || 0} bytes)`);
            }
        } catch (error) {
            let errorMsg = error.message;
            let errorData = null;
            if (error.response && error.response.data) {
                try {
                    errorData = JSON.parse(Buffer.from(error.response.data).toString());
                    errorMsg = errorData.message || errorMsg;
                } catch (e) {}
            }
            if (logger) logger.error(taskContext, `[FishAudio] API Error: ${errorMsg}`, { 
                status: error.response?.status,
                data: errorData || 'Could not parse error response'
            });
            return null;
        }
        return null;
    }
}

module.exports = FishAudioTTSProvider;
