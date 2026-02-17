const fs = require('fs-extra');
const path = require('path');

class TTSLogger {
    constructor(appDataPath) {
        this.logDir = path.join(appDataPath, 'DebugLog');
        this.logFile = path.join(this.logDir, `TTS_${this._getDateString()}.log`);
        this.ensureLogDir();
    }

    _getDateString() {
        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    }

    _getTimeString() {
        const now = new Date();
        return now.toISOString().replace('T', ' ').replace('Z', '');
    }

    async ensureLogDir() {
        try {
            await fs.ensureDir(this.logDir);
        } catch (error) {
            console.error('[TTSLogger] Failed to create log directory:', error);
        }
    }

    /**
     * Write a log entry
     * @param {string} level - INFO, DEBUG, WARN, ERROR, TRACE
     * @param {string} context - MsgID or Module Name
     * @param {string} message - Human readable message
     * @param {object} [data] - Optional JSON data
     */
    log(level, context, message, data = null) {
        const time = this._getTimeString();
        const contextStr = context ? `[${context}]` : '[-]';
        let logLine = `[${time}] [${level.padEnd(5)}] ${contextStr} ${message}`;
        
        if (data) {
            try {
                // Enhanced Sanitization for "Epic" Logging
                const dataStr = JSON.stringify(data, (key, value) => {
                    const lowerKey = key.toLowerCase();
                    if (key === 'audioData' || key === 'buffer' || key === 'data' && level !== 'TRACE') return '[Binary/Large Data]'; 
                    if (lowerKey.includes('key') || lowerKey.includes('token') || lowerKey.includes('auth')) return '***REDACTED***';
                    if (typeof value === 'string' && value.length > 500 && level !== 'TRACE') return value.substring(0, 500) + '... [TRUNCATED]';
                    return value;
                });
                logLine += ` ${dataStr}`;
            } catch (e) {
                logLine += ` [Data Serialization Error: ${e.message}]`;
            }
        }

        // Console output
        const colors = {
            'ERROR': '\x1b[31m', // Red
            'WARN': '\x1b[33m',  // Yellow
            'INFO': '\x1b[36m',  // Cyan
            'DEBUG': '\x1b[90m', // Gray
            'TRACE': '\x1b[35m'  // Magenta
        };
        const reset = '\x1b[0m';
        const color = colors[level] || reset;

        if (level !== 'TRACE' || process.env.DEBUG_TTS === 'true') {
            const consoleMsg = `${color}[TTS] [${level}] ${contextStr}${reset} ${message}`;
            if (level === 'ERROR') console.error(consoleMsg, data || '');
            else if (level === 'WARN') console.warn(consoleMsg, data || '');
            else console.log(consoleMsg);
        }

        // File output
        this._appendToFile(logLine);
    }

    generateTraceId() {
        return Math.random().toString(36).substring(2, 15);
    }

    info(context, message, data) { this.log('INFO', context, message, data); }
    debug(context, message, data) { this.log('DEBUG', context, message, data); }
    warn(context, message, data) { this.log('WARN', context, message, data); }
    error(context, message, data) { this.log('ERROR', context, message, data); }
    trace(context, message, data) { this.log('TRACE', context, message, data); }

    async _appendToFile(line) {
        try {
            await fs.appendFile(this.logFile, line + '\n');
        } catch (error) {
            console.error('[TTSLogger] Failed to write to log file:', error);
        }
    }
    
    // Performance Timing Helper
    startTimer(label) {
        return {
            label,
            start: process.hrtime.bigint()
        };
    }

    endTimer(timerObj, context = null) {
        if (!timerObj) return;
        const end = process.hrtime.bigint();
        const durationMs = Number(end - timerObj.start) / 1e6;
        this.info(context || 'Timer', `${timerObj.label} took ${durationMs.toFixed(2)}ms`);
        return durationMs;
    }
}

module.exports = TTSLogger;
