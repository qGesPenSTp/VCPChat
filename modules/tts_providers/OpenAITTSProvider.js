const BaseTTSProvider = require('./BaseTTSProvider');
const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

class OpenAITTSProvider extends BaseTTSProvider {
    constructor(config) {
        super(config);
        this.appDataPath = config.appDataPath || path.join(__dirname, '..', '..', 'AppData');
        this.cacheDir = path.join(this.appDataPath, 'tts_cache');
        this.apiKey = config.apiKey || ''; 
        this.apiUrl = config.apiUrl || 'https://api.openai.com/v1/audio/speech';
        this.model = config.model || 'tts-1'; 
        
        this.initCacheDir();
    }

    async initCacheDir() {
        try {
            await fs.mkdir(this.cacheDir, { recursive: true });
        } catch (error) {
            console.error("[OpenAITTS] Unable to create cache dir:", error);
        }
    }

    async getModels() {
        return {
            "alloy": "Alloy",
            "echo": "Echo",
            "fable": "Fable",
            "onyx": "Onyx",
            "nova": "Nova",
            "shimmer": "Shimmer"
        };
    }

    async generateAudio(text, voice, speed = 1.0, options = {}) {
        const apiKey = options.apiKey || this.apiKey;
        // Allow custom API URL from options or config, fallback to official endpoint
        const apiUrl = options.apiUrl || this.apiUrl || "https://api.openai.com/v1/audio/speech";
        const msgId = options.msgId || 'unknown_msg';
        
        if (!apiKey && !apiUrl.includes('localhost') && !apiUrl.includes('127.0.0.1')) {
             this.logWarn(msgId, "Warning: No API Key provided for remote endpoint.");
        }

        const cacheKey = crypto.createHash('md5').update(text + voice + speed + this.model + 'openai' + apiUrl).digest('hex');
        const cacheFilePath = path.join(this.cacheDir, `${cacheKey}.mp3`);

        try {
            const cachedAudio = await fs.readFile(cacheFilePath);
            this.logDebug(msgId, `Cache hit: ${cacheKey}`);
            return cachedAudio;
        } catch (error) {
            // Cache miss
        }

        const payload = {
            model: this.model,
            input: text,
            voice: voice,
            speed: speed
        };

        const headers = {
            'Authorization': `Bearer ${apiKey}`,
            'Content-Type': 'application/json'
        };

        const makeRequest = async (retryCount = 0) => {
            try {
                this.logInfo(msgId, `API Request (${retryCount + 1})`, { url: apiUrl, textLen: text.length });
                
                const timer = this.logger ? this.logger.startTimer('OpenAI API') : null;
                const response = await axios.post(apiUrl, payload, {
                    headers: headers,
                    responseType: 'arraybuffer',
                    timeout: 15000 
                });
                if (this.logger) this.logger.endTimer(timer, msgId);

                return Buffer.from(response.data);
            } catch (error) {
                if (retryCount < 2) {
                    this.logWarn(msgId, `Retrying... (${retryCount + 1})`, { error: error.message });
                    return await makeRequest(retryCount + 1);
                }
                throw error;
            }
        };

        try {
            const audioBuffer = await makeRequest();
            
            try {
                await fs.writeFile(cacheFilePath, audioBuffer);
            } catch (cacheError) {
                this.logError(msgId, "Failed to write cache", cacheError);
            }
            this.logInfo(msgId, `Generation success (${audioBuffer.length} bytes)`);
            return audioBuffer;
        } catch (error) {
            this.logError(msgId, "Generation Error", error.message);
            if (error.response && error.response.data) {
                try {
                    const errorDetail = JSON.parse(Buffer.from(error.response.data).toString());
                    this.logError(msgId, "API Error Details", errorDetail);
                } catch (e) {
                    // console.error("Raw Data:", Buffer.from(error.response.data).toString());
                }
            }
            return null;
        }
    }
}

module.exports = OpenAITTSProvider;
