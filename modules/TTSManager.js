const SovitsTTSProvider = require('./tts_providers/SovitsTTSProvider');
const OpenAITTSProvider = require('./tts_providers/OpenAITTSProvider');
const EdgeTTSProvider = require('./tts_providers/EdgeTTSProvider');
const FishAudioTTSProvider = require('./tts_providers/FishAudioTTSProvider');
const CustomCloudTTSProvider = require('./tts_providers/CustomCloudTTSProvider');
const TTSLogger = require('./utils/TTSLogger');
const path = require('path');

class TTSManager {
    constructor(appDataPath) {
        this.appDataPath = appDataPath;
        this.logger = new TTSLogger(appDataPath);
        this.logger.info('TTSManager', 'Initializing TTS Manager...');

        this.providers = {};
        this.isSpeaking = false;
        this.speechQueue = [];
        this.currentSpeechItemId = null;
        this.sessionId = 0;

        this._initProviders();
    }

    _initProviders() {
        const commonConfig = {
            appDataPath: this.appDataPath,
            logger: this.logger
        };

        this.registerProvider('sovits', new SovitsTTSProvider(commonConfig));
        this.registerProvider('openai', new OpenAITTSProvider(commonConfig));
        this.registerProvider('edge', new EdgeTTSProvider(commonConfig));
        this.registerProvider('fishaudio', new FishAudioTTSProvider(commonConfig));
        this.registerProvider('custom', new CustomCloudTTSProvider(commonConfig));
    }

    registerProvider(name, providerInstance) {
        this.providers[name] = providerInstance;
        this.logger.debug('TTSManager', `Provider registered: ${name}`);
    }

    getProvider(name) {
        return this.providers[name] || this.providers['sovits'];
    }

    updateProviderConfig(name, config) {
        this.logger.info('TTSManager', `Updating config for provider: ${name}`, config);
        const providerConfig = {
            appDataPath: this.appDataPath,
            logger: this.logger,
            ...config
        };

        if (name === 'openai') {
            this.providers['openai'] = new OpenAITTSProvider(providerConfig);
        } else if (name === 'sovits') {
             this.providers['sovits'] = new SovitsTTSProvider(providerConfig);
        } else if (name === 'edge') {
             this.providers['edge'] = new EdgeTTSProvider(providerConfig);
        } else if (name === 'fishaudio') {
             this.providers['fishaudio'] = new FishAudioTTSProvider(providerConfig);
        } else if (name === 'custom') {
             this.providers['custom'] = new CustomCloudTTSProvider(providerConfig);
        }
    }

    async getModels(providerName, forceRefresh = false) {
        this.logger.debug('TTSManager', `Getting models for ${providerName} (forceRefresh: ${forceRefresh})`);
        const provider = this.getProvider(providerName);
        if (!provider) return {};
        return await provider.getModels(forceRefresh);
    }

    splitText(text) {
        const trimmedText = text.trim();
        if (!trimmedText) return [];

        const firstNewlineIndex = trimmedText.indexOf('\n');
        const firstParagraph = (firstNewlineIndex === -1) ? trimmedText : trimmedText.substring(0, firstNewlineIndex);
        const otherParagraphs = (firstNewlineIndex === -1) ? '' : trimmedText.substring(firstNewlineIndex + 1);

        const chunks = [];
        // Unicode: \u3002 = \u3002, \uFF01 = \uFF01, \uFF1F = \uFF1F
        const sentenceEndRegex = /.+?[\u3002\uFF01\uFF1F!?]/;
        const match = firstParagraph.match(sentenceEndRegex);

        if (match) {
            let firstChunk = match[0];
            let restOfFirstParagraph = firstParagraph.substring(firstChunk.length).trim();
            if (/[锛侊紵!]$/.test(firstChunk) && restOfFirstParagraph) {
                const nextSentenceMatch = restOfFirstParagraph.match(sentenceEndRegex);
                if (nextSentenceMatch) {
                    firstChunk += nextSentenceMatch[0];
                    restOfFirstParagraph = restOfFirstParagraph.substring(nextSentenceMatch[0].length).trim();
                }
            }
            chunks.push(firstChunk);
            if (restOfFirstParagraph) chunks.push(restOfFirstParagraph);
        } else {
            if (firstParagraph.trim()) chunks.push(firstParagraph.trim());
        }

        if (otherParagraphs.trim()) {
            chunks.push(...otherParagraphs.split('\n').filter(line => line.trim() !== ''));
        }

        return chunks.filter(c => c.length > 0);
    }

    _segmentTextForBilingualTTS(text, primaryRegexStr, secondaryRegexStr) {
        if (!secondaryRegexStr) {
            const regex = primaryRegexStr ? new RegExp(primaryRegexStr, 'g') : null;
            if (regex) {
                const matches = text.match(regex);
                return matches ? [{ text: matches.join('\n'), lang: 'primary' }] : [];
            }
            return [{ text, lang: 'primary' }];
        }

        try {
            const secondaryRegex = new RegExp(secondaryRegexStr, 'g');
            const segments = [];
            let lastIndex = 0;
            let match;

            while ((match = secondaryRegex.exec(text)) !== null) {
                if (match.index > lastIndex) {
                    segments.push({ text: this._sanitizeTextForTTS(text.substring(lastIndex, match.index)), lang: 'primary' });
                }
                segments.push({ text: this._sanitizeTextForTTS(match[1] || match[0]), lang: 'secondary' });
                lastIndex = match.index + match[0].length;
            }

            if (lastIndex < text.length) {
                segments.push({ text: this._sanitizeTextForTTS(text.substring(lastIndex)), lang: 'primary' });
            }

            if (primaryRegexStr) {
                const primaryRegex = new RegExp(primaryRegexStr, 'g');
                return segments.map(seg => {
                    if (seg.lang === 'primary') {
                        const matches = seg.text.match(primaryRegex);
                        seg.text = matches ? matches.join('\n') : '';
                    }
                    return seg;
                }).filter(seg => seg.text.trim() !== '');
            }

            return segments.filter(seg => seg.text.trim() !== '');

        } catch (e) {
            this.logger.error('TTSManager', `Invalid regex provided for bilingual segmentation: ${e.message}`);
            return [{ text, lang: 'primary' }];
        }
    }

    _sanitizeTextForTTS(text, enableFilter = true) {
        if (!text) return "";
        let cleaned = text;
        const traceContext = 'TTS:Sanitize';

        if (enableFilter) {
            const steps = [
                // 1. Remove YAML Frontmatter & Technical Meta
                { name: 'YAML_Metadata', regex: /^\s*---[\s\S]*?---\s*/g },
                { name: 'Tech_Metrics', regex: /^\s*[a-z_]+_avg:.*$/gm },
                { name: 'Tech_Tags', regex: /^\s*tags:[\s\S]*?(\n(?![ \t]))/gm },
                { name: 'Field_Names', regex: /^\s*(type|review_type|year|week|month):.*$/gm },
                
                // 2. Remove VCP System Markers
                { name: 'VCP_Guarding', regex: /🛡️ \[StopMode Guarding\.\.\.\][\s\S]*?Active/g },
                { name: 'VCP_Tool_Result_Full', regex: /VCP-ToolResult[\s\S]*?返回内容:[\s\S]*?(\n(?![ \t\r])|$)/g },
                { name: 'VCP_Status_Icons', regex: /✅ SUCCESS|❌ ERROR|🔍 路径勘探中|🧠 记忆召回完成|🤔 换个思路|💡 直接探查目录结构/g },
                { name: 'VCP_Tool_Usage_Tags', regex: /<vcp_(tool_use|tool_result|memo|thought)[\s\S]*?<\/vcp_\1>/g },
                
                // 3. Remove Tool Requests
                { name: 'VCP_Tool_Request', regex: /<<<\[TOOL_REQUEST\]>>>[\s\S]*?<<<\[END_TOOL_REQUEST\]>>>/g },
                { name: 'VCP_Tool_Request_Cleanup', regex: /<<<\[?TOOL_REQUEST\]?>>>|<<<\[?END_TOOL_REQUEST\]?>>>/g },
                
                // 4. Remove Internal Blocks & VCP Logs
                { name: 'Daily_Note_Block', regex: /<<<DailyNoteStart>>>[\s\S]*?<<<DailyNoteEnd>>>/g },
                { name: 'Daily_Note_Detail', regex: /【日记详情】[\s\S]*?(\n\n|$)/g },
                { name: 'VCP_System_Logs', regex: /^\s*(>> tool_name:|command:|maid:|Date:|Content:).*$/gm },
                { name: 'VCP_Event_Markers', regex: /\[\[VCP_EVENT:.*?\]\]/g },
                { name: 'VCP_Generic_Result', regex: /\[\[VCP.*?\]\]/g },

                // 5. Cleanup Markdown Structures
                { name: 'Code_Blocks', regex: /```[\s\S]*?```/g },
                { name: 'Markdown_Callouts', regex: /^\s*\[!.*?\]/gm },
                { name: 'Markdown_Checkboxes', regex: /^\s*- \[ [x ] \] /gm },
                { name: 'Markdown_Headers', regex: /^\s*#+ /gm },
                { name: 'Markdown_Bold_Triple', regex: /(\*{3}|___)(.*?)\1/g, replacement: '$2' },
                { name: 'Markdown_Bold_Double', regex: /(\*{2}|__)(.*?)\1/g, replacement: '$2' },
                { name: 'Markdown_Italic_Single', regex: /(\*|_)(.*?)\1/g, replacement: '$2' },
                
                // 6. Neutralize Brackets & Structural Symbols
                { name: 'VCP_Brackets', regex: /《《|》》|<<<|>>>/g },
                { name: 'VCP_Flow_Markers', regex: /「始」|「末」/g },
                { name: 'Double_Brackets', regex: /\[\[(.*?)\]\]/g, replacement: '$1' },
                { name: 'Double_Percents', regex: /%%(.*?)%%/g, replacement: '$1' },
                { name: 'Curly_Braces', regex: /\{\{(.*?)\}\}/g, replacement: '$1' },
                
                // 7. Remove HTML & Entities
                { name: 'HTML_Code', regex: /<(script|style)[\s\S]*?<\/ \1>/gi },
                { name: 'HTML_Buttons', regex: /<button[\s\S]*?>[\s\S]*?<\/button>/g, replacement: '[点击选项]' },
                { name: 'Generic_HTML', regex: /<[^>]+>/g },
                { name: 'HTML_Entities', regex: /&nbsp;|&lt;|&gt;|&amp;|&quot;/g, replacement: (m) => ({'&nbsp;':' ','&lt;':'<','&gt;':'>','&amp;':'&','&quot;':'"'}[m]) },

                // 8. Voice Cleanup
                { name: 'Speaker_Prefix', regex: /^\s*(\[.*?\] .*?: |荧-.*?:\s*)/gm }, 
                { name: 'Image_Placeholders', regex: /!\[.*?\]\([^)]*\)/g, replacement: '[图片]' },
                { name: 'Link_Cleanup', regex: /\[([^\]]+)\]\([^)]*\)/g, replacement: '$1' }
            ];

            steps.forEach(step => {
                const matches = cleaned.match(step.regex);
                if (matches) {
                    this.logger.trace(traceContext, `Filter [${step.name}] matched ${matches.length} items.`, { 
                        samples: matches.map(m => m.substring(0, 50).replace(/\n/g, ' ') + (m.length > 50 ? '...' : '')) 
                    });
                    cleaned = cleaned.replace(step.regex, step.replacement !== undefined ? step.replacement : '');
                }
            });
        }

        // Final cleanup: Excessive newlines and spacing
        cleaned = cleaned.replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ').trim();
        
        this.logger.debug(traceContext, `Sanitization complete. Length: ${text.length} -> ${cleaned.length}`);
        return cleaned;
    }

    speak(options, sender) {
        const traceId = this.logger.generateTraceId();
        const msgId = options.msgId || 'unknown';
        const context = `${msgId}:${traceId}`;
        const stack = new Error().stack;

        this.logger.info(context, `>>> [TTS Request Received]`, {
            ...options,
            text: options.text?.substring(0, 100) + (options.text?.length > 100 ? '...' : ''),
            stack: stack // Captures the call stack
        });

        let { text, voice, speed, msgId: _, ttsRegex, voiceSecondary, ttsRegexSecondary, provider, enableFilter, enableTtsSanitization } = options;
        if (!text) {
            this.logger.warn(context, 'Empty text received, skipping.');
            return;
        }

        // --- Auto-detect Provider ---
        const isUuid = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/i.test(id);
        let effectiveProvider = provider || 'sovits';
        if (effectiveProvider === 'sovits' && isUuid(voice)) {
            effectiveProvider = 'fishaudio';
            this.logger.debug(context, `Provider auto-corrected to 'fishaudio' based on UUID voice fingerprint.`);
        }
        
        // --- Pre-processing / Sanitization ---
        const shouldFilter = enableTtsSanitization !== undefined ? enableTtsSanitization : (enableFilter !== false);
        const sanitizedText = this._sanitizeTextForTTS(text, shouldFilter);
        
        this.logger.trace(context, 'Text sanitization completed.', { 
            originalLength: text.length, 
            sanitizedLength: sanitizedText.length,
            preview: sanitizedText.substring(0, 100)
        });

        // --- Bilingual Segmentation ---
        this.logger.debug(context, `Starting bilingual segmentation...`, { 
            primaryRegex: ttsRegex, 
            secondaryRegex: ttsRegexSecondary 
        });
        
        const segments = this._segmentTextForBilingualTTS(sanitizedText, ttsRegex, ttsRegexSecondary);    
        if (segments.length === 0) {
            this.logger.warn(context, 'No segments to speak after processing.');
            return;
        }

        this.logger.trace(context, `Segmentation results: ${segments.length} segments found.`, { segments });

        // --- Task Creation & Chunking ---
        const tasks = segments.map((seg, segIdx) => {
            const taskVoice = seg.lang === 'secondary' && voiceSecondary ? voiceSecondary : voice;
            let taskProvider = effectiveProvider;
            if (seg.lang === 'secondary' && isUuid(taskVoice) && taskProvider !== 'fishaudio') {
                taskProvider = 'fishaudio';
            }

            const chunks = this.splitText(seg.text);
            this.logger.trace(context, `Segment #${segIdx} (${seg.lang}) split into ${chunks.length} chunks.`);

            return chunks.map((chunk, chunkIdx) => ({
                ...options,
                text: chunk, 
                voice: taskVoice, 
                speed, 
                msgId: options.msgId, 
                sender, 
                providerName: taskProvider,
                provider: taskProvider,
                traceId,
                meta: { segIdx, chunkIdx, isLast: (segIdx === segments.length - 1 && chunkIdx === chunks.length - 1) }
            }));
        }).flat();

        this.logger.info(context, `Finalized ${tasks.length} TTS tasks added to queue.`, { 
            provider: effectiveProvider,
            totalChars: sanitizedText.length
        });

        this.speechQueue.push(...tasks);
        this.processQueue();
    }

    async processQueue() {
        if (this.isSpeaking || this.speechQueue.length === 0) return;
        this.isSpeaking = true;
        const loopSessionId = this.sessionId;
        
        this.logger.debug('TTSManager', `Queue processing started. Session: ${loopSessionId}, Items: ${this.speechQueue.length}`);

        while (this.speechQueue.length > 0) {
            if (this.sessionId !== loopSessionId) {
                this.logger.warn('TTSManager', `Session changed (${loopSessionId} -> ${this.sessionId}), clearing queue.`);
                break;
            }

            const currentTask = this.speechQueue.shift();
            const taskContext = `${currentTask.msgId}:${currentTask.traceId}`;
            const meta = currentTask.meta;

            this.logger.debug(taskContext, `Synthesizing chunk [${meta.segIdx}-${meta.chunkIdx}] (${currentTask.text.length} chars)...`, {
                provider: currentTask.providerName,
                voice: currentTask.voice
            });

            const timer = this.logger.startTimer(`Synthesis:${meta.segIdx}-${meta.chunkIdx}`);
            const provider = this.getProvider(currentTask.providerName);
            
            let audioBuffer = null;
            if (provider) {
                try { 
                    audioBuffer = await provider.generateAudio(currentTask.text, currentTask.voice, currentTask.speed, currentTask); 
                } catch(e) {
                    this.logger.error(taskContext, `Synthesis failed for chunk [${meta.segIdx}-${meta.chunkIdx}]: ${e.message}`, { error: e });
                }
            } else {
                this.logger.error(taskContext, `Provider not found: ${currentTask.providerName}`);
            }

            const duration = this.logger.endTimer(timer, taskContext);

            if (this.sessionId !== loopSessionId) {
                this.logger.warn(taskContext, `Playback aborted: session invalidated during synthesis.`);
                break;
            }

            if (audioBuffer && currentTask.sender && !currentTask.sender.isDestroyed()) {
                this.logger.trace(taskContext, `Sending audio data to renderer (${audioBuffer.byteLength} bytes).`);
                currentTask.sender.send('play-tts-audio', { 
                    audioData: audioBuffer.toString('base64'), 
                    msgId: currentTask.msgId, 
                    sessionId: loopSessionId,
                    meta: { ...meta, duration }
                });
            } else if (!audioBuffer) {
                this.logger.warn(taskContext, `Synthesis returned null buffer for chunk [${meta.segIdx}-${meta.chunkIdx}].`);
            }
        }
        
        this.logger.debug('TTSManager', `Queue processing finished or aborted.`);
        this.isSpeaking = false;
    }

    stop() {
        this.speechQueue = [];
        this.isSpeaking = false;
        this.sessionId++; // 关键：使当前所有操作和事件失效
        this.logger.info('TTSManager', `Stop called. New session ID: ${this.sessionId}`);
        
        // 发送停止信号给渲染进程，确保音频播放立即中断
        if (this.sendStopSignal) {
            this.sendStopSignal();
        }
    }
}

module.exports = TTSManager;
