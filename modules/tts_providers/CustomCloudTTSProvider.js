const OpenAITTSProvider = require('./OpenAITTSProvider');

class CustomCloudTTSProvider extends OpenAITTSProvider {
    constructor(config) {
        super(config);
        this.model = config.model || 'tts-1'; 
    }

    async getModels() {
        return {
            "alloy": "Alloy (示例)",
            "echo": "Echo (示例)"
        };
    }

    async generateAudio(text, voice, speed = 1.0, options = {}) {
        // 自定义渠道必须优先使用 options.apiUrl
        const apiUrl = options.apiUrl || this.apiUrl;
        const model = options.model || this.model;
        
        // 重新调用基类逻辑，但手动注入自定义 URL
        const customOptions = {
            ...options,
            apiUrl: apiUrl,
            model: model
        };
        
        // 我们不直接调用 super.generateAudio，因为基类现在被我改成了硬编码
        // 所以这里我们要手动实现请求逻辑
        return await this._performCustomRequest(text, voice, speed, customOptions);
    }

    async _performCustomRequest(text, voice, speed, options) {
        const axios = require('axios');
        const crypto = require('crypto');
        const fs = require('fs').promises;
        const path = require('path');

        const cacheKey = crypto.createHash('md5').update(text + voice + speed + options.model + (options.apiUrl || '')).digest('hex');
        const cacheFilePath = path.join(this.cacheDir, `${cacheKey}.mp3`);

        try {
            const cachedAudio = await fs.readFile(cacheFilePath);
            return cachedAudio;
        } catch (e) {}

        const payload = {
            model: options.model,
            input: text,
            voice: voice,
            speed: speed
        };

        try {
            console.log(`[CustomTTS] Requesting: ${options.apiUrl}`);
            const response = await axios.post(options.apiUrl, payload, {
                headers: {
                    'Authorization': `Bearer ${options.apiKey}`,
                    'Content-Type': 'application/json'
                },
                responseType: 'arraybuffer',
                timeout: 30000
            });
            const buffer = Buffer.from(response.data);
            await fs.writeFile(cacheFilePath, buffer);
            return buffer;
        } catch (error) {
            console.error("[CustomTTS] Error:", error.message);
            return null;
        }
    }
}

module.exports = CustomCloudTTSProvider;