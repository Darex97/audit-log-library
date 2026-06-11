//#region src/emitter.ts
var e = class {
	constructor() {
		this.handlers = {};
	}
	on(e, t) {
		return (this.handlers[e] ??= /* @__PURE__ */ new Set()).add(t), () => this.off(e, t);
	}
	off(e, t) {
		this.handlers[e]?.delete(t);
	}
	emit(e, t) {
		this.handlers[e]?.forEach((n) => {
			try {
				n(t);
			} catch (t) {
				console.error("[audit-log] listener for", String(e), "threw", t);
			}
		});
	}
	clear() {
		this.handlers = {};
	}
}, t = class {
	constructor(e, t, n, r) {
		this.storage = e, this.transport = t, this.emitter = n, this.timer = null, this.failures = 0, this.flushing = !1, this.paused = !1, this.stopped = !1, this.batchSize = r?.batchSize ?? 50, this.flushIntervalMs = r?.flushIntervalMs ?? 5e3, this.retryBaseMs = r?.retryBaseMs ?? 2e3, this.retryMaxMs = r?.retryMaxMs ?? 6e4;
	}
	start() {
		this.stopped = !1, this.scheduleNext(this.flushIntervalMs);
	}
	stop() {
		this.stopped = !0, this.timer && clearTimeout(this.timer), this.timer = null;
	}
	pause() {
		this.paused = !0;
	}
	resume() {
		this.paused = !1, this.flush();
	}
	scheduleNext(e) {
		this.stopped || (this.timer && clearTimeout(this.timer), this.timer = setTimeout(() => void this.flush(), e));
	}
	async flush() {
		if (!(this.flushing || this.paused || this.stopped)) {
			this.flushing = !0;
			try {
				let e = await this.storage.getUnsynced(this.batchSize);
				if (e.length === 0) {
					this.scheduleNext(this.flushIntervalMs);
					return;
				}
				try {
					await this.transport.send(e), await this.storage.markSynced(e.map((e) => e.id).filter((e) => e !== void 0)), this.failures = 0, this.emitter.emit("shipped", e);
					let t = e.length === this.batchSize ? 0 : this.flushIntervalMs;
					this.scheduleNext(t);
				} catch (e) {
					this.failures++, this.emitter.emit("shipError", e instanceof Error ? e : Error(String(e))), this.scheduleNext(this.backoff());
				}
			} finally {
				this.flushing = !1;
			}
		}
	}
	backoff() {
		let e = this.retryBaseMs * 2 ** Math.min(this.failures - 1, 10), t = Math.min(e, this.retryMaxMs);
		return Math.round(t * (.5 + Math.random() * .5));
	}
};
async function n(e, t, n) {
	try {
		await t(e);
	} catch (e) {
		await n.add({
			action: "onLog.failed",
			payload: { error: e instanceof Error ? e.message : String(e) },
			level: "error",
			timestamp: Date.now(),
			synced: 1
		});
	}
}
//#endregion
//#region src/storage.ts
var r = 2;
function i(e) {
	e.indexNames.contains("timestamp") || e.createIndex("timestamp", "timestamp"), e.indexNames.contains("synced") || e.createIndex("synced", "synced");
}
var a = class {
	constructor(e) {
		this.db = null, this.dbName = e?.dbName || "audit-log-db", this.storeName = e?.storeName || "logs", this.ready = this.init();
	}
	whenReady() {
		return this.ready;
	}
	init() {
		return new Promise((e, t) => {
			let n = indexedDB.open(this.dbName, r);
			n.onupgradeneeded = (e) => {
				let t = e.target.result, n = e.target.transaction;
				if (!t.objectStoreNames.contains(this.storeName)) {
					i(t.createObjectStore(this.storeName, {
						keyPath: "id",
						autoIncrement: !0
					}));
					return;
				}
				let r = n.objectStore(this.storeName);
				if (r.keyPath !== "id") {
					let e = r.getAll();
					e.onsuccess = () => {
						let n = e.result ?? [];
						t.deleteObjectStore(this.storeName);
						let r = t.createObjectStore(this.storeName, {
							keyPath: "id",
							autoIncrement: !0
						});
						i(r);
						for (let e of n) {
							let { id: t, ...n } = e;
							r.add({
								...n,
								synced: 1
							});
						}
					};
					return;
				}
				i(r);
			}, n.onsuccess = (t) => {
				this.db = t.target.result, e();
			}, n.onerror = () => t(n.error);
		});
	}
	tx(e) {
		if (!this.db) throw Error("audit-log DB not initialized");
		return this.db.transaction(this.storeName, e).objectStore(this.storeName);
	}
	async add(e) {
		return await this.ready, new Promise((t, n) => {
			let r = this.tx("readwrite").add(e);
			r.onsuccess = () => t({
				...e,
				id: r.result
			}), r.onerror = () => n(r.error);
		});
	}
	async getAll() {
		return await this.ready, new Promise((e, t) => {
			let n = this.tx("readonly").getAll();
			n.onsuccess = () => e(n.result), n.onerror = () => t(n.error);
		});
	}
	async getUnsynced(e) {
		return await this.ready, new Promise((t, n) => {
			let r = this.tx("readonly").index("synced").getAll(IDBKeyRange.only(0), e);
			r.onsuccess = () => t(r.result), r.onerror = () => n(r.error);
		});
	}
	async markSynced(e) {
		if (await this.ready, e.length !== 0) return new Promise((t, n) => {
			let r = this.tx("readwrite");
			for (let t of e) {
				let e = r.get(t);
				e.onsuccess = () => {
					let t = e.result;
					t && (t.synced = 1, r.put(t));
				};
			}
			r.transaction.oncomplete = () => t(), r.transaction.onerror = () => n(r.transaction.error);
		});
	}
	async deleteOlderThan(e) {
		return await this.ready, new Promise((t, n) => {
			let r = this.tx("readwrite").index("timestamp"), i = IDBKeyRange.upperBound(e, !0), a = 0, o = r.openCursor(i);
			o.onsuccess = () => {
				let e = o.result;
				e && (e.delete(), a++, e.continue());
			}, o.transaction.oncomplete = () => t(a), o.transaction.onerror = () => n(o.transaction.error);
		});
	}
	async count() {
		return await this.ready, new Promise((e, t) => {
			let n = this.tx("readonly").count();
			n.onsuccess = () => e(n.result), n.onerror = () => t(n.error);
		});
	}
	async trimToMax(e) {
		await this.ready;
		let t = await this.count();
		if (t <= e) return 0;
		let n = t - e;
		return new Promise((e, t) => {
			let r = this.tx("readwrite").openCursor(), i = 0;
			r.onsuccess = () => {
				let e = r.result;
				e && i < n && (e.value.synced === 1 && (e.delete(), i++), e.continue());
			}, r.transaction.oncomplete = () => e(i), r.transaction.onerror = () => t(r.transaction.error);
		});
	}
	async clearAll() {
		return await this.ready, new Promise((e, t) => {
			let n = this.tx("readwrite");
			n.clear(), n.transaction.oncomplete = () => e(), n.transaction.onerror = () => t(n.transaction.error);
		});
	}
}, o = [
	"password",
	"pass",
	"pwd",
	"token",
	"accesstoken",
	"refreshtoken",
	"authorization",
	"auth",
	"secret",
	"apikey",
	"api_key",
	"creditcard",
	"card",
	"cardnumber",
	"cvv",
	"ssn",
	"pin"
], s = [/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, /\b(?:\d[ -]?){13,16}\b/g];
function c(e) {
	let t = 5381;
	for (let n = 0; n < e.length; n++) t = t * 33 ^ e.charCodeAt(n);
	return "h_" + (t >>> 0).toString(16);
}
function l(e, t, n) {
	switch (t) {
		case "remove": return;
		case "hash": return c(typeof e == "string" ? e : JSON.stringify(e));
		default: return n;
	}
}
function u(e) {
	if (!e) return null;
	let t = e.keys ?? o, n = e.patterns ?? s;
	return t.length === 0 && n.length === 0 ? null : {
		keySet: new Set(t.map((e) => e.toLowerCase())),
		patterns: n,
		strategy: e.strategy ?? "mask",
		replacement: e.replacement ?? "[REDACTED]"
	};
}
function d(e, t) {
	let n = e;
	for (let e of t.patterns) n = n.replace(e, (e) => String(l(e, t.strategy, t.replacement) ?? ""));
	return n;
}
function f(e, t) {
	return t ? p(e, t, /* @__PURE__ */ new WeakSet()) : e;
}
function p(e, t, n) {
	if (typeof e == "string") return d(e, t);
	if (typeof e != "object" || !e) return e;
	if (n.has(e)) return "[Circular]";
	if (n.add(e), Array.isArray(e)) return e.map((e) => p(e, t, n));
	let r = {};
	for (let [i, a] of Object.entries(e)) if (t.keySet.has(i.toLowerCase())) {
		let e = l(a, t.strategy, t.replacement);
		e !== void 0 && m(r, i, e);
	} else m(r, i, p(a, t, n));
	return r;
}
function m(e, t, n) {
	t === "__proto__" || t === "constructor" || t === "prototype" ? Object.defineProperty(e, t, {
		value: n,
		enumerable: !0,
		writable: !0,
		configurable: !0
	}) : e[t] = n;
}
//#endregion
//#region src/utils.ts
function h(e) {
	let t = e ? new Date(e) : /* @__PURE__ */ new Date(), n = (e) => e.toString().padStart(2, "0");
	return `${t.getFullYear()}-${n(t.getMonth() + 1)}-${n(t.getDate())} ${n(t.getHours())}:${n(t.getMinutes())}:${n(t.getSeconds())}`;
}
async function g() {
	try {
		return (await import("exceljs")).default;
	} catch {
		throw Error("Excel export requires the optional \"exceljs\" package. Install it (npm i exceljs) or use downloadLogs(\"json\").");
	}
}
async function _(e) {
	let t = new (await (g())).Workbook(), n = t.addWorksheet("Logs");
	n.columns = Object.keys(e[0]).map((e) => ({
		header: e,
		key: e
	})), n.getRow(1).eachCell((e) => {
		e.font = {
			bold: !0,
			color: { argb: "FFFFFFFF" }
		}, e.fill = {
			type: "pattern",
			pattern: "solid",
			fgColor: { argb: "FF2C2C2A" }
		};
	});
	let r = {
		info: {
			bg: "FFE6F1FB",
			font: "FF0C447C"
		},
		warn: {
			bg: "FFFAEEDA",
			font: "FF633806"
		},
		error: {
			bg: "FFFCEBEB",
			font: "FF791F1F"
		},
		debug: {
			bg: "FFE1F5EE",
			font: "FF085041"
		}
	};
	return e.forEach((e) => {
		let t = {
			...e,
			payload: typeof e.payload == "object" ? JSON.stringify(e.payload) : e.payload,
			context: typeof e.context == "object" ? JSON.stringify(e.context) : e.context
		}, i = n.addRow(t), a = r[e.level ?? "info"];
		i.eachCell((e) => {
			e.fill = {
				type: "pattern",
				pattern: "solid",
				fgColor: { argb: a.bg }
			}, e.font = { color: { argb: a.font } };
		});
	}), n.columns.forEach((e) => {
		let t = e.header ? e.header.length * 1.5 : 10;
		n.getColumn(e.key).eachCell({ includeEmpty: !1 }, (e) => {
			let n = e.value ? e.value.toString().length : 0;
			n > t && (t = n);
		}), e.width = t + 4;
	}), t.xlsx.writeBuffer();
}
function v(e) {
	return {
		...e,
		timestamp: h(e.timestamp)
	};
}
async function y(e, t = "json") {
	let n = (/* @__PURE__ */ new Date()).toISOString(), r = e.map(v);
	if (r.length === 0) return;
	let { saveAs: i } = await import("file-saver");
	if (t === "json") i(new Blob([JSON.stringify(r, null, 2)], { type: "application/json" }), `audit-logs-${n}.json`);
	else if (t === "excel") {
		let e = await _(r);
		i(new Blob([e], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `audit-logs-${n}.xlsx`);
	} else if (t === "both") {
		let { default: e } = await import("jszip"), t = new e();
		t.file("audit-logs.json", JSON.stringify(r, null, 2)), t.file("audit-logs.xlsx", await _(r)), i(await t.generateAsync({ type: "blob" }), `audit-logs-${n}.zip`);
	}
}
//#endregion
//#region src/types.ts
var b = {
	debug: 10,
	info: 20,
	warn: 30,
	error: 40
}, x = {
	log: "info",
	warn: "warn",
	error: "error"
};
function S(e, t = {}) {
	let n = t.console ?? !0, r = t.errors ?? !0, i = [], a = !1, o = (t, n, r, i) => {
		if (!a) {
			a = !0;
			try {
				Promise.resolve(e.log(t, n, r, {
					type: i,
					url: typeof location < "u" ? location.href : void 0
				})).catch(() => {});
			} finally {
				a = !1;
			}
		}
	};
	if (n && typeof console < "u" && Object.keys(x).forEach((e) => {
		let t = console[e].bind(console);
		console[e] = (...n) => {
			t(...n), o(String(n[0] ?? ""), (n.length <= 2 ? n[1] : n.slice(1)) ?? null, x[e], "console");
		}, i.push(() => {
			console[e] = t;
		});
	}), r && typeof window < "u") {
		let e = window.onerror;
		window.onerror = (t, n, r, i, a) => (o(t ? String(t) : "Unknown error", {
			source: n,
			lineno: r,
			colno: i,
			stack: a?.stack ?? null
		}, "error", "window.onerror"), e?.(t, n, r, i, a) ?? !1), i.push(() => {
			window.onerror = e;
		});
		let t = window.onunhandledrejection;
		window.onunhandledrejection = (e) => {
			o("Unhandled promise rejection", { reason: e.reason?.message ?? e.reason ?? null }, "error", "unhandledrejection"), t?.call(window, e);
		}, i.push(() => {
			window.onunhandledrejection = t;
		});
	}
	return () => i.forEach((e) => e());
}
//#endregion
//#region src/transport/signalr.ts
var C = class {
	constructor(e) {
		this.options = e, this.connection = null, this.commandHandler = null, this.stateHandler = null, this.uploadMethod = e.uploadMethod ?? "UploadLogs", this.commandMethod = e.commandMethod ?? "AuditCommand";
	}
	async start() {
		this.setState("connecting");
		let e = this.options.connection ?? await this.build();
		this.connection = e, e.on(this.commandMethod, (e) => {
			let t = w(e);
			t && this.commandHandler?.(t);
		}), e.onreconnecting(() => this.setState("reconnecting")), e.onreconnected(() => this.setState("connected")), e.onclose(() => this.setState("disconnected")), await e.start(), this.setState("connected");
	}
	async stop() {
		await this.connection?.stop(), this.connection = null, this.setState("disconnected");
	}
	async send(e) {
		if (!this.connection) throw Error("SignalR connection not started");
		if (this.connection.state !== "Connected") throw Error(`SignalR not connected (state: ${this.connection.state})`);
		await this.connection.invoke(this.uploadMethod, e);
	}
	onCommand(e) {
		this.commandHandler = e;
	}
	onStateChange(e) {
		this.stateHandler = e;
	}
	setState(e) {
		this.stateHandler?.(e);
	}
	async build() {
		if (!this.options.url) throw Error("SignalRTransport requires either `url` or `connection`");
		let e;
		try {
			e = await import("@microsoft/signalr");
		} catch {
			throw Error("SignalRTransport requires the \"@microsoft/signalr\" package. Install it: npm i @microsoft/signalr");
		}
		let t = new e.HubConnectionBuilder().withUrl(this.options.url, { accessTokenFactory: this.options.accessTokenFactory });
		return this.options.automaticReconnect !== !1 && (t = t.withAutomaticReconnect()), t.build();
	}
};
function w(e) {
	return typeof e == "string" ? { type: e } : e && typeof e == "object" && "type" in e ? e : null;
}
//#endregion
//#region src/index.ts
var T = 1440 * 60 * 1e3, E = class {
	constructor(n) {
		this.emitter = new e(), this.redaction = u(void 0), this.sessionId = D(), this.writesSinceTrim = 0, this.storage = new a(n), this.maxDays = n?.maxDays ?? 30, this.maxEntries = n?.maxEntries, this.minSeverity = b[n?.minLevel ?? "debug"], this.redaction = u(n?.redaction), this.getContext = n?.getContext, this.onLog = n?.onLog, this.transport = n?.transport, this.maintenance(), this.pruneTimer = setInterval(() => void this.maintenance(), T), this.transport && (this.transport.onCommand((e) => this.handleCommand(e)), this.transport.onStateChange?.((e) => this.emitter.emit("state", e)), this.shipper = new t(this.storage, this.transport, this.emitter, n?.shipper), this.transport.start().then(() => this.shipper.start()).catch((e) => this.emitter.emit("shipError", k(e))));
	}
	on(e, t) {
		return this.emitter.on(e, t);
	}
	getSessionId() {
		return this.sessionId;
	}
	async log(e, t, r = "info", i) {
		if (b[r] < this.minSeverity) return;
		let a = {
			...this.getContext?.(),
			...i
		}, o = {
			action: e,
			payload: f(t, this.redaction),
			level: r,
			timestamp: Date.now(),
			sessionId: this.sessionId,
			context: f(a, this.redaction),
			synced: 0
		}, s = await this.storage.add(o);
		this.emitter.emit("log", s), this.maybeTrim(), !this.transport && this.onLog ? await n(s, this.onLog, this.storage) : this.shipper?.flush();
	}
	maybeTrim() {
		if (this.maxEntries === void 0) return;
		let e = Math.max(1, Math.min(200, Math.floor(this.maxEntries / 5)));
		++this.writesSinceTrim < e || (this.writesSinceTrim = 0, this.storage.trimToMax(this.maxEntries).catch((e) => this.emitter.emit("shipError", k(e))));
	}
	async flush() {
		await this.shipper?.flush();
	}
	async getLogs() {
		return (await this.storage.getAll()).sort((e, t) => e.timestamp - t.timestamp);
	}
	async downloadLogs(e = "json") {
		await y(await this.getLogs(), e);
	}
	async clearLogs() {
		await this.storage.clearAll();
	}
	destroy() {
		clearInterval(this.pruneTimer), this.shipper?.stop(), this.transport?.stop(), this.emitter.clear();
	}
	async maintenance() {
		try {
			await this.storage.deleteOlderThan(Date.now() - this.maxDays * T), this.maxEntries !== void 0 && await this.storage.trimToMax(this.maxEntries);
		} catch (e) {
			this.emitter.emit("shipError", k(e));
		}
	}
	handleCommand(e) {
		switch (this.emitter.emit("command", e), e.type) {
			case "flush":
			case "pull":
				this.flush();
				break;
			case "clear":
				this.clearLogs();
				break;
			case "pause":
				this.shipper?.pause();
				break;
			case "resume":
				this.shipper?.resume();
				break;
			case "setLevel":
				O(e.payload) && (this.minSeverity = b[e.payload]);
				break;
		}
	}
};
function D() {
	return typeof crypto < "u" && "randomUUID" in crypto ? crypto.randomUUID() : `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
function O(e) {
	return e === "debug" || e === "info" || e === "warn" || e === "error";
}
function k(e) {
	return e instanceof Error ? e : Error(String(e));
}
//#endregion
export { E as AuditLog, C as SignalRTransport, S as setupGlobalLogging };
