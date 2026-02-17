const BaseTTSProvider = require('./BaseTTSProvider');
const WebSocket = require('ws');
const crypto = require('crypto');
const axios = require('axios');
const fs = require('fs').promises;
const path = require('path');

class EdgeTTSProvider extends BaseTTSProvider {
    constructor(config) {
        super(config);
        this.appDataPath = config.appDataPath || path.join(__dirname, '..', '..', 'AppData');
        this.cacheDir = path.join(this.appDataPath, 'tts_cache');
        this.modelsCachePath = path.join(this.appDataPath, 'edge_models.json');
        
        this.trustedClientToken = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
        this.voiceListUrl = `https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/voices/list?trustedclienttoken=${this.trustedClientToken}`;
        this.wssUrl = `wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1?TrustedClientToken=${this.trustedClientToken}`;
        
        this.initCacheDir();
    }

    async initCacheDir() {
        try {
            await fs.mkdir(this.cacheDir, { recursive: true });
        } catch (error) {}
    }

    async getModels(forceRefresh = false) {
        if (!forceRefresh) {
            try {
                const cachedModels = await fs.readFile(this.modelsCachePath, 'utf-8');
                return JSON.parse(cachedModels);
            } catch (error) {}
        }

        try {
            const response = await axios.get(this.voiceListUrl, { headers: this._getWssHeaders() });
            if (Array.isArray(response.data)) {
                const voices = {};
                response.data.forEach(v => {
                    voices[v.ShortName] = `${v.LocalName} (${v.ShortName})`; 
                });
                await fs.writeFile(this.modelsCachePath, JSON.stringify(voices, null, 2));
                return voices;
            }
        } catch (error) {
            console.error("[EdgeTTS] Failed to fetch voices:", error.message);
        }

        return {
            "zh-CN-XiaoxiaoNeural": "Xiaoxiao (Chinese)",
            "zh-CN-YunxiNeural": "Yunxi (Chinese)",
            "en-US-GuyNeural": "Guy (English US)"
        };
    }

    _createSSML(text, voice, speed) {
        let speedStr = "+0%";
        if (speed !== 1.0) {
            const percentage = Math.round((speed - 1.0) * 100);
            speedStr = (percentage >= 0 ? "+" : "") + percentage + "%";
        }
        return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'>
                <voice name='${voice}'>
                    <prosody rate='${speedStr}' pitch='+0Hz'>${text}</prosody>
                </voice>
            </speak>`;
    }

    _getWssHeaders() {
        const uas = [
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36"
        ];
        return {
            "Pragma": "no-cache",
            "Cache-Control": "no-cache",
            "User-Agent": uas[Math.floor(Math.random() * uas.length)],
            "Origin": "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold",
            "Accept-Encoding": "gzip, deflate, br",
            "Accept-Language": "en-US,en;q=0.9"
        };
    }

    async generateAudio(text, voice, speed = 1.0, options = {}) {
        const cacheKey = crypto.createHash('md5').update(text + voice + speed + 'edge').digest('hex');
        const cacheFilePath = path.join(this.cacheDir, `${cacheKey}.mp3`);

        try {
            const cachedAudio = await fs.readFile(cacheFilePath);
            return cachedAudio;
        } catch (error) {}

        for (let i = 0; i < 3; i++) {
            try {
                const buffer = await this._performSynthesis(text, voice, speed);
                if (buffer) {
                    await fs.writeFile(cacheFilePath, buffer);
                    return buffer;
                }
            } catch (err) {
                console.warn(`[EdgeTTS] Attempt ${i + 1} failed: ${err.message}`);
                if (i === 2) throw err;
                await new Promise(r => setTimeout(resolve, 1000 * (i + 1))); // Exponential backoff
            }
        }
        return null;
    }

    _performSynthesis(text, voice, speed) {
        return new Promise((resolve, reject) => {
            const requestId = crypto.randomUUID().replace(/-/g, '');
            const ws = new WebSocket(this.wssUrl, { headers: this._getWssHeaders() });
            const audioChunks = [];
            let isResolved = false;

            const timer = setTimeout(() => {
                if (!isResolved) {
                    ws.terminate();
                    reject(new Error("Timeout"));
                }
            }, 20000);

            ws.on('open', () => {
                const configMsg = `X-Timestamp:${new Date().toString()}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n` +
                    JSON.stringify({
                        context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: "false", wordBoundaryEnabled: "false" }, outputFormat: "audio-24khz-48kbitrate-mono-mp3" } } }
                    });
                ws.send(configMsg);
                const ssml = this._createSSML(text, voice, speed);
                const ssmlMsg = `X-RequestId:${requestId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${new Date().toString()}\r\nPath:ssml\r\n\r\n` + ssml;
                ws.send(ssmlMsg);
            });

            ws.on('message', (data, isBinary) => {
                if (isBinary) {
                    if (data.length > 2) {
                        const headerLength = data.readUInt16BE(0);
                        audioChunks.push(data.subarray(2 + headerLength));
                    }
                } else if (data.toString().includes("Path:turn.end")) {
                    ws.close();
                }
            });

            ws.on('close', () => {
                isResolved = true;
                clearTimeout(timer);
                resolve(audioChunks.length > 0 ? Buffer.concat(audioChunks) : null);
            });

            ws.on('error', (err) => {
                isResolved = true;
                clearTimeout(timer);
                reject(err);
            });
        });
    }
}

module.exports = EdgeTTSProvider;
