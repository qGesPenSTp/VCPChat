class BaseTTSProvider {
    constructor(config) {
        this.config = config || {};
        this.logger = config.logger;
    }

    logInfo(context, message, data) {
        if (this.logger) this.logger.info(context, message, data);
    }

    logDebug(context, message, data) {
        if (this.logger) this.logger.debug(context, message, data);
    }

    logWarn(context, message, data) {
        if (this.logger) this.logger.warn(context, message, data);
    }

    logError(context, message, data) {
        if (this.logger) this.logger.error(context, message, data);
    }

    logTrace(context, message, data) {
        if (this.logger) this.logger.trace(context, message, data);
    }

    /**
     * Get list of available voices/models
     * @returns {Promise<Array<{id: string, name: string}>>}
     */
    async getModels() {
        throw new Error('getModels must be implemented');
    }

    /**
     * Generate audio from text
     * @param {string} text 
     * @param {string} voice 
     * @param {number} speed 
     * @param {object} options 
     * @returns {Promise<Buffer>} Audio buffer (MP3/WAV)
     */
    async generateAudio(text, voice, speed, options) {
        throw new Error('generateAudio must be implemented');
    }
}

module.exports = BaseTTSProvider;