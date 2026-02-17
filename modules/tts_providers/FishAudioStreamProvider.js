const axios = require('axios');
const EventEmitter = require('events');
const { HttpsProxyAgent } = require('https-proxy-agent');

/**
 * Smart buffer to handle fragmented text chunks from LLM.
 * Aggregates tokens until a sentence boundary is found or timeout/size limit is reached.
 */
class SmartSentenceBuffer {
    constructor(sender) {
        this.sender = sender;
        this.buffer = "";
        this.lastFlushTime = Date.now();
        this.maxSize = 200; 
        this.delimiters = /[.。！？!?;；\n]/;
    }

    push(text) {
        if (!text) return;
        this.buffer += text;
        this.tryFlush();
    }

    tryFlush() {
        const now = Date.now();
        const match = this.buffer.match(this.delimiters);
        if (match) {
            const splitIdx = match.index + 1;
            const sentence = this.buffer.substring(0, splitIdx);
            if (sentence.trim()) {
                this.sender(sentence);
            }
            this.buffer = this.buffer.substring(splitIdx);
            this.lastFlushTime = now;
            if (this.buffer.length > 0) this.tryFlush(); 
            return;
        }

        if (this.buffer.length >= this.maxSize) {
            this.sender(this.buffer);
            this.buffer = "";
            this.lastFlushTime = now;
            return;
        }
    }
    
    forceFlush() {
        if (this.buffer && this.buffer.trim()) {
            this.sender(this.buffer);
            this.buffer = "";
            this.lastFlushTime = Date.now();
        }
    }
}

/**
 * REST-based Streaming Provider
 * Simulates streaming by sending sentence-level requests to Fish Audio REST API
 * and streaming the response chunks immediately.
 */
class FishAudioStreamProvider extends EventEmitter {
    constructor(config) {
        super();
        this.apiUrl = "https://api.fish.audio/v1/tts";
        this.apiKey = config.apiKey;
        this.proxy = config.proxy || process.env.http_proxy;
        this.queue = [];
        this.isProcessing = false;
        
        // Configuration state
        this.sessionConfig = null;

        // Buffer for text streaming
        this.buffer = new SmartSentenceBuffer((text) => this._queueSentence(text));
    }

    connect() {
        // No persistent connection needed for REST, just ready state
        process.nextTick(() => this.emit('ready'));
    }

    startSession(options = {}) {
        this.sessionConfig = {
            reference_id: options.voiceId || "8ef4a238714b45718ce04243307c57a7",
            format: "pcm",
            sample_rate: 24000,
            latency: "normal" // REST works best with normal or balanced
        };
        this.buffer = new SmartSentenceBuffer((text) => this._queueSentence(text));
        return true;
    }

    streamText(textChunk) {
        this.buffer.push(textChunk);
    }

    finishSession() {
        this.buffer.forceFlush();
        // Wait for queue to drain? 
        // For now, we just ensure buffer is flushed.
        // The queue processing will emit 'finish' when done if we track it, 
        // but for simple stream, we can just let it run.
    }

    _queueSentence(text) {
        this.queue.push(text);
        this._processQueue();
    }

    async _processQueue() {
        if (this.isProcessing || this.queue.length === 0) return;
        this.isProcessing = true;

        const text = this.queue.shift();
        
        try {
            await this._synthesizeSentence(text);
        } catch (err) {
            console.error('[FishAudio] Synthesis error:', err.message);
            this.emit('error', err);
        } finally {
            this.isProcessing = false;
            if (this.queue.length > 0) {
                this._processQueue();
            } else {
                // If queue empty, maybe session done? 
                // We don't emit finish here because more text might come from LLM.
                // Finish is usually manual or implied by silence.
            }
        }
    }

    async _synthesizeSentence(text) {
        // console.log(`[FishAudio] Requesting: "${text.substring(0, 20)}"...`);
        
        const payload = {
            text: text,
            ...this.sessionConfig,
            normalize: true
        };

        const axiosConfig = {
            headers: {
                "Authorization": `Bearer ${this.apiKey}`,
                "Content-Type": "application/json"
            },
            responseType: 'stream'
        };

        if (this.proxy) {
            axiosConfig.httpsAgent = new HttpsProxyAgent(this.proxy);
        }

        const response = await axios.post(this.apiUrl, payload, axiosConfig);

        return new Promise((resolve, reject) => {
            response.data.on('data', (chunk) => {
                this.emit('audio', chunk);
            });

            response.data.on('end', () => {
                resolve();
            });

            response.data.on('error', (err) => {
                reject(err);
            });
        });
    }
    
    close() {
        this.queue = [];
        this.isProcessing = false;
    }
}

module.exports = FishAudioStreamProvider;
