export class STTError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.name = "STTError";
        this.code = code;
    }
}
function getSpeechRecognitionCtor(win = globalThis) {
    const ctor = win.webkitSpeechRecognition ?? win.SpeechRecognition;
    return typeof ctor === "function" ? ctor : null;
}
/**
 * Push-to-talk browser speech input using webkitSpeechRecognition.
 * Configured strictly with interimResults=false, continuous=false, and lang="en-IN".
 */
export class BrowserSTTProvider {
    id = "browser-webkit-stt";
    activeRecognition = null;
    host;
    constructor(host = globalThis) {
        this.host = host;
    }
    isSupported() {
        return getSpeechRecognitionCtor(this.host) !== null;
    }
    listenOnce(options) {
        const Ctor = getSpeechRecognitionCtor(this.host);
        if (!Ctor) {
            return Promise.reject(new STTError("unsupported", "Speech recognition is not supported."));
        }
        this.stop();
        return new Promise((resolve, reject) => {
            const recognition = new Ctor();
            this.activeRecognition = recognition;
            let settled = false;
            recognition.lang = options.lang;
            recognition.interimResults = false;
            recognition.continuous = false;
            recognition.maxAlternatives = 1;
            const finishResolve = (result) => {
                if (settled)
                    return;
                settled = true;
                if (this.activeRecognition === recognition)
                    this.activeRecognition = null;
                resolve(result);
            };
            const finishReject = (code, message) => {
                if (settled)
                    return;
                settled = true;
                if (this.activeRecognition === recognition)
                    this.activeRecognition = null;
                reject(new STTError(code, message));
            };
            recognition.onresult = (event) => {
                const alt = event.results?.[0]?.[0];
                const transcript = String(alt?.transcript ?? "").trim();
                const confidence = typeof alt?.confidence === "number" ? alt.confidence : undefined;
                finishResolve({ transcript, confidence });
            };
            recognition.onerror = (event) => {
                const code = event.error || "stt-error";
                finishReject(code, `Speech recognition error: ${code}`);
            };
            recognition.onend = () => {
                if (!settled) {
                    finishResolve({ transcript: "" });
                }
            };
            try {
                recognition.start();
            }
            catch (err) {
                finishReject("start-failed", err instanceof Error ? err.message : "Could not start speech recognition.");
            }
        });
    }
    stop() {
        if (!this.activeRecognition)
            return;
        const rec = this.activeRecognition;
        this.activeRecognition = null;
        try {
            rec.stop();
        }
        catch {
            try {
                rec.abort();
            }
            catch {
                // Ignore already-stopped recognition instances.
            }
        }
    }
}
