// Bhashini (Government of India language platform) — translation, speech to
// text and text to speech for Indian languages. Shared by the RouteMaster
// Admin server and the app's Cloud Functions (identical copy at
// functions/bhashini.js in the app repo; keep both files the same).
//
// Keys: BHASHINI_USER_ID and BHASHINI_ULCA_KEY (Secret Manager), from
// bhashini.gov.in › sign in › My Profile. "NOT_SET" or empty = off.
// Flow (Bhashini "pipeline" API):
//   1. config call (userID + ulcaApiKey) → serviceId + inference key/URL
//      (kept in memory for 1 hour per task and language pair)
//   2. compute call → result
"use strict";

const CONFIG_URL = "https://meity-auth.ulcacontrib.org/ulca/apis/v0/model/getModelsPipeline";
const PIPELINE_ID = "64392f96daac500b55c543cd"; // MeitY pipeline (translation, ASR, TTS)
const LANGS = ["en", "hi", "gu", "mr", "pa", "ta", "te", "kn", "bn"];

class BhashiniError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function createBhashini({getUserId, getApiKey, fetchImpl}) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const cache = new Map();
  const clean = (v) => {
    const s = String(v || "").trim();
    return s && s !== "NOT_SET" ? s : "";
  };
  const connected = () => !!(clean(getUserId && getUserId()) && clean(getApiKey && getApiKey()));

  async function post(url, headers, body, ms = 30000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const res = await doFetch(url, {method: "POST", signal: ctl.signal,
        headers: {"Content-Type": "application/json", "Accept": "*/*", ...headers}, body: JSON.stringify(body)});
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new BhashiniError("error", String(json.message || json.detail || `Bhashini error (${res.status}).`).slice(0, 200));
      }
      return json;
    } catch (e) {
      if (e instanceof BhashiniError) throw e;
      throw new BhashiniError("error", e.name === "AbortError" ? "Bhashini didn't answer in time." : "Couldn't reach Bhashini.");
    } finally {
      clearTimeout(timer);
    }
  }

  // Step 1: which service to use for this task + language(s).
  async function configFor(taskType, language) {
    if (!connected()) throw new BhashiniError("not_connected", "Bhashini isn't connected yet (no keys).");
    const key = taskType + ":" + JSON.stringify(language);
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit;
    const json = await post(CONFIG_URL, {userID: clean(getUserId()), ulcaApiKey: clean(getApiKey())}, {
      pipelineTasks: [{taskType, config: {language}}],
      pipelineRequestConfig: {pipelineId: PIPELINE_ID},
    });
    const conf = (((json.pipelineResponseConfig || [])[0] || {}).config || [])[0] || {};
    const ep = json.pipelineInferenceAPIEndPoint || {};
    const auth = ep.inferenceApiKey || {};
    if (!conf.serviceId || !ep.callbackUrl || !auth.value) {
      throw new BhashiniError("unsupported", "Bhashini has no service for this language.");
    }
    const out = {serviceId: conf.serviceId, url: ep.callbackUrl, header: auth.name || "Authorization",
      key: auth.value, until: Date.now() + 3600e3};
    cache.set(key, out);
    return out;
  }

  async function compute(c, task, inputData) {
    const json = await post(c.url, {[c.header]: c.key}, {pipelineTasks: [task], inputData}, 60000);
    return ((json.pipelineResponse || [])[0]) || {};
  }

  // Text between symbols/emoji at the ends is translated; the ends are kept.
  function split(text) {
    const m = String(text).match(/^([^\p{L}]*)([\s\S]*?)([^\p{L}]*)$/u);
    return m ? [m[1], m[2], m[3]] : ["", String(text), ""];
  }

  /** Translate a list of texts (max 25). Returns the same number of strings. */
  async function translate(texts, target, source = "en") {
    if (!LANGS.includes(target) || !LANGS.includes(source)) throw new BhashiniError("unsupported", "Language not supported.");
    if (target === source) return texts.slice();
    const parts = texts.slice(0, 25).map(split);
    const todo = parts.map((p, i) => ({i, s: p[1]})).filter((x) => /\p{L}/u.test(x.s));
    const out = parts.map((p) => p.join(""));
    if (!todo.length) return out;
    const language = {sourceLanguage: source, targetLanguage: target};
    const c = await configFor("translation", language);
    const res = await compute(c, {taskType: "translation", config: {language, serviceId: c.serviceId}},
        {input: todo.map((x) => ({source: x.s}))});
    const got = res.output || [];
    todo.forEach((x, k) => {
      const t = got[k] && got[k].target;
      if (t) out[x.i] = parts[x.i][0] + t + parts[x.i][2];
    });
    return out;
  }

  /** Text to speech: returns base64 WAV. */
  async function tts(text, lang, gender = "female") {
    if (!LANGS.includes(lang)) throw new BhashiniError("unsupported", "Language not supported.");
    const language = {sourceLanguage: lang};
    const c = await configFor("tts", language);
    const res = await compute(c, {taskType: "tts", config: {language, serviceId: c.serviceId, gender}},
        {input: [{source: String(text).slice(0, 1500)}]});
    const a = (res.audio || [])[0] || {};
    if (!a.audioContent) throw new BhashiniError("error", "Bhashini returned no audio.");
    return a.audioContent;
  }

  /** Speech to text: base64 WAV (16 kHz mono) → text. */
  async function asr(audioBase64, lang) {
    if (!LANGS.includes(lang)) throw new BhashiniError("unsupported", "Language not supported.");
    const language = {sourceLanguage: lang};
    const c = await configFor("asr", language);
    const res = await compute(c, {taskType: "asr", config: {language, serviceId: c.serviceId,
      audioFormat: "wav", samplingRate: 16000}}, {audio: [{audioContent: audioBase64}]});
    return String(((res.output || [])[0] || {}).source || "");
  }

  return {connected, translate, tts, asr};
}

module.exports = {createBhashini, BhashiniError, LANGS};
