/**
 * Local browser speech output using window.speechSynthesis.
 */
export class BrowserTTSProvider {
    id = "browser-speech-synthesis";
    host;
    settleCurrent = null;
    constructor(host = globalThis) {
        this.host = host;
    }
    isSupported() {
        return (typeof this.host.speechSynthesis?.speak === "function" &&
            typeof this.host.SpeechSynthesisUtterance === "function");
    }
    speak(text, options) {
        const clean = String(text ?? "").trim();
        if (!clean || !this.isSupported()) {
            return Promise.resolve();
        }
        this.stop();
        const synthesis = this.host.speechSynthesis;
        const UtteranceCtor = this.host.SpeechSynthesisUtterance;
        return new Promise((resolve) => {
            let settled = false;
            const done = () => {
                if (settled)
                    return;
                settled = true;
                if (this.settleCurrent === done)
                    this.settleCurrent = null;
                resolve();
            };
            this.settleCurrent = done;
            const utterance = new UtteranceCtor(clean);
            utterance.lang = options.lang;
            utterance.onend = done;
            utterance.onerror = done;
            try {
                synthesis.speak(utterance);
            }
            catch {
                done();
            }
        });
    }
    stop() {
        try {
            this.host.speechSynthesis?.cancel();
        }
        catch {
            // Ignore synthesis cancel failures when no speech is active.
        }
        this.settleCurrent?.();
    }
}
