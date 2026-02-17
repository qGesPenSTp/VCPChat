const BaseTTSProvider = require('./BaseTTSProvider');
const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

class SovitsTTSProvider extends BaseTTSProvider {
    constructor(config) {
        super(config);
        this.appDataPath = config.appDataPath || path.join(__dirname, '..', '..', 'AppData');
        this.cacheDir = path.join(this.appDataPath, 'tts_cache');
        this.modelsCachePath = path.join(this.appDataPath, 'sovits_models.json');
        
        // 探测列表：包含适配器和原生核心的所有可能变体
        this.testNodes = [
            "http://127.0.0.1:3456",
            "http://localhost:3456",
            "http://127.0.0.1:9880",
            "http://localhost:9880",
            "http://127.0.0.1:8000"
        ];

        // 如果配置中提供了 apiUrl，则将其添加到探测列表的最前面
        if (config.apiUrl) {
            // 去除末尾的斜杠（如果有）
            const customUrl = config.apiUrl.replace(/\/+$/, '');
            console.log(`[SovitsTTSProvider] Adding custom API URL to test nodes: ${customUrl}`);
            this.testNodes.unshift(customUrl);
        }
        
        this.initCacheDir();
    }

    async initCacheDir() {
        try { await fs.mkdir(this.cacheDir, { recursive: true }); } catch (error) {}
    }

    async getModels(forceRefresh = false) {
        if (!forceRefresh) {
            try {
                const cachedModels = await fs.readFile(this.modelsCachePath, 'utf-8');
                const parsed = JSON.parse(cachedModels);
                // 如果缓存中不是 fallback 模型，则直接返回
                if (parsed && !parsed["Firefly-e15_v1"]) {
                    this.logDebug('SovitsTTS', 'Returning cached models');
                    return parsed;
                }
            } catch (error) {}
        }

        let models = {};
        this.logInfo('SovitsTTS', `Starting model probe on nodes: ${this.testNodes.join(', ')}`);
        
        for (const node of this.testNodes) {
            try {
                // 1. 尝试 OpenAI 格式
                const r1 = await axios.get(`${node}/v1/models`, { timeout: 5000 }).catch((err) => {
                    return null;
                });
                
                if (r1 && r1.data && Array.isArray(r1.data.data)) {
                    r1.data.data.forEach(m => models[m.id] = m.id);
                    this.logInfo('SovitsTTS', `Found OpenAI format models at ${node}`);
                }
                
                // 2. 尝试 speakers 格式 (原生核心)
                if (Object.keys(models).length === 0) {
                    const r2 = await axios.get(`${node}/speakers`, { timeout: 5000 }).catch((err) => {
                        return null;
                    });
                    
                    if (r2 && r2.data && r2.data.speakers) {
                        r2.data.speakers.forEach(s => models[s] = s);
                        this.logInfo('SovitsTTS', `Found Speakers format models at ${node}`);
                    }
                }

                if (Object.keys(models).length > 0) {
                    // 成功获取模型后，立即保存到缓存并返回
                    await fs.writeFile(this.modelsCachePath, JSON.stringify(models, null, 2));
                    return models;
                }
            } catch (e) {
                this.logDebug('SovitsTTS', `Node ${node} probe failed: ${e.message}`);
            }
        }

        if (Object.keys(models).length === 0) {
            this.logWarn("SovitsTTS", "No models found at any node. Using fallback.");
            models = { "Firefly-e15_v1": "Firefly-e15_v1", "kokomi2-e10_v2": "kokomi2-e10_v2" };
            // Fallback 模式不写入缓存，或者写入一个标记
        }

        return models;
    }

    async generateAudio(text, voice, speed = 1.0, options = {}) {
        const cacheKey = crypto.createHash('md5').update(text + voice + speed + 'sovits_v6_final').digest('hex');
        const cacheFilePath = path.join(this.cacheDir, `${cacheKey}.mp3`);
        const msgId = options.msgId || 'unknown_msg';

        try {
            const cachedAudio = await fs.readFile(cacheFilePath);
            this.logDebug(msgId, 'Cache hit for audio generation');
            return cachedAudio;
        } catch (error) {}

        this.logInfo(msgId, `Generating audio via Sovits`, { voice, speed, textLen: text.length });

        for (const node of this.testNodes) {
            // 根据模型名称动态确定语言 (精华逻辑注入)
            let promptLang = "中文";
            if (voice && (voice.includes('日语') || voice.includes('jp'))) {
                promptLang = "日语";
            } else if (voice && (voice.includes('英语') || voice.includes('en'))) {
                promptLang = "英语";
            }

            const configs = [
                { 
                    url: `${node}/v1/audio/speech`, 
                    data: { 
                        model: "gpt-sovits", 
                        input: text, 
                        voice: voice, 
                        speed: speed,
                        ...options 
                    } 
                },
                // 显式支持 v2ProPlus 协议
                {
                    url: `${node}/`,
                    data: {
                        model: "tts-v2ProPlus",
                        input: text,
                        voice: voice,
                        speed: speed,
                        prompt_lang: promptLang
                    }
                },
                { url: `${node}/tts`, data: { text, text_lang: "zh", ref_audio_path: (voice && voice !== 'default') ? voice : "", prompt_lang: promptLang, speed_factor: speed } },
                { url: `${node}/`, data: { text, text_lang: "zh", speed_factor: speed } }
            ];

            for (const config of configs) {
                try {
                    const timer = this.logger ? this.logger.startTimer('Sovits API') : null;
                    this.logTrace(msgId, `Sending request to ${config.url}`, config.data);

                    const response = await axios.post(config.url, config.data, {
                        responseType: 'arraybuffer',
                        timeout: 60000 // 增加到 60 秒，生成可能很慢
                    });

                    if (this.logger) this.logger.endTimer(timer, msgId);

                    if (response.data && response.data.byteLength > 200) {
                        const buffer = Buffer.from(response.data);
                        await fs.writeFile(cacheFilePath, buffer);
                        this.logInfo(msgId, `Successfully generated audio via ${config.url} (${buffer.length} bytes)`);
                        return buffer;
                    }
                } catch (e) {
                    this.logWarn(msgId, `Attempt failed: ${config.url}`, { error: e.message });
                }
            }
        }

        this.logError(msgId, "All generation attempts failed.");
        return null;
    }
}

module.exports = SovitsTTSProvider;
