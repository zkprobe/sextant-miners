// Media provenance miner (MEDIA_AUTHENTICITY_CHECK_GENERAL, route media-provenance).
// Provenance first: Wikimedia file pages through the MediaWiki API (categories, templates, extmetadata, EXIF that
// Commons extracted, page text), then the file's own bytes (EXIF, XMP DigitalSourceType, C2PA manifests, PNG text
// chunks from image generators). A dated snapshot of a file page or of its metadata carried in the question is
// authoritative and is read with the same rules. No model is used: the verdict comes from a rule table and the
// answer from fixed templates.
import { http, nowIso, questionOf } from "./core.mjs";
import { parseMedia } from "./media_meta.mjs";

export const VERDICTS = ["Authentic", "Likely authentic", "Manipulated", "Likely manipulated", "Synthetic", "Inconclusive"];
const MAX_BYTES = 8 * 1024 * 1024;

// Image and video generators. Matched only in generator fields, categories or "made with X" phrases.
const GEN = "Midjourney|DALL[-·. ]?E(?:\\s?[23])?|Stable[ -]?Diffusion|SDXL|SD ?[123]\\.\\d|ComfyUI|AUTOMATIC1111|A1111|Forge WebUI|InvokeAI|Fooocus|NovelAI|Adobe Firefly|Firefly|Imagen(?: ?\\d)?|Gemini|Nano Banana|Google AI|OpenAI|ChatGPT|GPT-4o|GPT[- ]?Image|Sora|Bing Image Creator|Image Creator|Microsoft Designer|Copilot|Meta AI|Imagine with Meta|Grok|Aurora|Ideogram|Leonardo(?:\\.Ai)?|FLUX(?:\\.1)?|Black Forest Labs|Krea|Playground ?AI|Runway(?: Gen-?\\d)?|Kling|Veo(?: ?\\d)?|Pika|Luma(?: Dream Machine)?|Hailuo|Craiyon|NightCafe|DreamStudio|Draw Things|DiffusionBee|Civitai|Tensor\\.Art|SeaArt|PixAI|Hunyuan|Kolors|Recraft|Reve|Qwen[- ]Image|Seedream|Jimeng|Doubao|Dreamina|Wan ?2\\.\\d|Artbreeder|Wombo|Dream by WOMBO|Lensa|Deep Dream|DeepDream|StyleGAN|This Person Does Not Exist|Generative Fill";
// Names that are also ordinary words or other things (the Gemini spacecraft, aurora, Pika) are left out of this
// strict list, which is used for categories and prose. They count only inside generator fields such as EXIF Software.
const GEN_STRICT = "Midjourney|DALL[-·. ]?E(?:\\s?[23])?|Stable[ -]?Diffusion|SDXL|ComfyUI|AUTOMATIC1111|InvokeAI|Fooocus|NovelAI|Adobe Firefly|Imagen \\d|Google Imagen|Nano Banana|ChatGPT|GPT-4o|GPT[- ]?Image|OpenAI Sora|Bing Image Creator|Microsoft Designer|Ideogram|Leonardo\\.Ai|FLUX\\.1|Black Forest Labs|Playground ?AI|Craiyon|NightCafe|DreamStudio|Draw Things|DiffusionBee|Hunyuan(?:Image|Video)?|Kolors|Recraft|Seedream|Dreamina|Artbreeder|StyleGAN|This Person Does Not Exist|Dream by WOMBO";
const GEN_STRICT_RE = new RegExp(`\\b(?:${GEN_STRICT})\\b`, "i");
const GEN_TOOL_RE = new RegExp(`^(?:.*\\b)?(?:${GEN})\\b`, "i");
const EDIT_AI_RE = /\b(?:generative\s*(?:fill|expand|edit|erase|remove)|magic\s*(?:editor|eraser)|best\s*take|ai[- ]?(?:upscal\w*|enhanc\w*|coloui?ri[sz]\w*|restor\w*|edit\w*|modif\w*|alter\w*|retouch\w*|expan\w*|extend\w*|generated\s*fill)|(?:upscal\w*|coloui?ri[sz]\w*|enhanc\w*|restor\w*|edit\w*|modif\w*|alter\w*|retouch\w*|inpaint\w*|outpaint\w*|swap\w*)\s+(?:with|by|using|via)\s+(?:an?\s+)?(?:ai\b|artificial intelligence|neural|machine learning|topaz|real-?esrgan|esrgan|gfpgan|codeformer|remini|waifu2x|deepai|palette\.fm|myheritage)|edited\s*with\s*(?:google\s*)?ai|inpaint\w*|outpaint\w*|face[- ]?swap\w*|deepfake\w*)\b/i;
const MANIP_RE = /\b(?:photo\s*-?\s*montages?|retouched(?:\s*pictures?)?|doctored|manipulated\s*(?:photo\w*|images?|pictures?|media)|digitally\s*(?:altered|edited|manipulated|modified|composited|retouched|added|removed)|composite\s*(?:images?|photo\w*|pictures?)|composited|photoshopped|fake\s*(?:photo\w*|images?|pictures?)|faked\s*(?:photo\w*|images?)|hoax\s*(?:photo\w*|images?)|altered\s*(?:photo\w*|images?|pictures?)|spliced|sky\s*replace\w*|coloui?ri[sz]ed(?:\s*(?:photo\w*|images?|pictures?|versions?))?)\b/i;
const NEG_BEFORE = /\b(?:no|not|without|never|none|nothing|neither|nor|isn't|wasn't|aren't|weren't|lacks?|absent|free\s*of|zero|non)\b[^.;\n]{0,28}$/i;
const NEG_AFTER = /^[\s"'*:=)\]]{0,4}(?:none|no\b|not\s*(?:present|found|detected|listed)|absent|n\/a|false|missing)/i;

// A field value written inline ends at a line break, a semicolon, a sentence end, a stray closing bracket or the next "Key:".
function cutValue(v) {
  let x = String(v || "").split(/\n|;|\|/)[0];
  x = x.replace(/\.\s.*$/, "").replace(/\.$/, "");
  if (!x.includes("(")) x = x.replace(/\).*$/, "");
  x = x.replace(/,?\s+(?:and\s+)?[A-Z][\w-]*(?:\s+[A-Za-z][\w-]*){0,2}\s*[:=].*$/, "");
  x = x.replace(/\s+(?:with|records?|recording|and|which|that)\s+(?:action|actions|digital\w*|the)\b.*$/i, "");
  return x.replace(/["'\s,]+$/, "").replace(/^["'\s]+/, "").trim();
}
const sanitize = (s, n = 160) => String(s ?? "").replace(/<(span|div)[^>]*display:\s*none[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#039;|&#39;/g, "'").replace(/\s+/g, " ").trim().slice(0, n);
const exifDate = (s) => { const m = /^(\d{4})[:-](\d{2})[:-](\d{2})/.exec(String(s || "")); return m && m[1] !== "0000" ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const quote = (s) => `"${s}"`;
// "Canon" + "Canon EOS 40D" reads as "Canon EOS 40D".
const cameraName = (make, model) => { const a = sanitize(make || "", 40), b = sanitize(model || "", 60); return !a ? b : !b ? a : b.toLowerCase().startsWith(a.split(/\s+/)[0].toLowerCase()) ? b : `${a} ${b}`; };

function negated(text, index, length) {
  const before = text.slice(Math.max(0, index - 40), index);
  const after = text.slice(index + length, index + length + 24);
  return NEG_BEFORE.test(before.split(/\bbut\b|\bhowever\b/i).pop()) || NEG_AFTER.test(after);
}

function firstMatch(re, text) {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  for (const m of text.matchAll(g)) if (!negated(text, m.index, m[0].length)) return m;
  return null;
}

// IPTC digital source type codes and what each one means for the verdict.
const DST = {
  trainedAlgorithmicMedia: { kind: "synthetic", text: "trainedAlgorithmicMedia (created by a trained AI model)" },
  algorithmicMedia: { kind: "synthetic", text: "algorithmicMedia (created purely by an algorithm)" },
  compositeWithTrainedAlgorithmicMedia: { kind: "aiEdit", text: "compositeWithTrainedAlgorithmicMedia (a capture edited with AI generated elements)" },
  compositeSynthetic: { kind: "manip", text: "compositeSynthetic (a composite that includes synthetic elements)" },
  composite: { kind: "manip", text: "composite (made from several sources)" },
  compositeCapture: { kind: "capture", text: "compositeCapture (several captures combined, for example HDR)" },
  digitalCapture: { kind: "capture", text: "digitalCapture (an original camera capture)" },
  negativeFilm: { kind: "capture", text: "negativeFilm (a scan of a film negative)" },
  positiveFilm: { kind: "capture", text: "positiveFilm (a scan of a slide)" },
  print: { kind: "capture", text: "print (a scan of a print)" },
  minorHumanEdits: { kind: "capture", text: "minorHumanEdits (a capture with minor human edits)" },
  algorithmicallyEnhanced: { kind: "capture", text: "algorithmicallyEnhanced (a capture with minor algorithmic corrections)" },
  digitalArt: { kind: "art", text: "digitalArt (made by a person with digital tools)" },
  digitalCreation: { kind: "art", text: "digitalCreation (made by a person with digital tools)" },
  dataDrivenMedia: { kind: "art", text: "dataDrivenMedia (rendered from data)" },
  virtualRecording: { kind: "art", text: "virtualRecording (recorded in a virtual environment)" },
  screenCapture: { kind: "art", text: "screenCapture (a screenshot)" },
};
function dstCode(v) {
  const m = /digitalsourcetype\/(\w+)|^(\w+)$/i.exec(String(v || "").trim());
  const code = m ? (m[1] || m[2]) : null;
  if (!code) return null;
  const key = Object.keys(DST).find((k) => k.toLowerCase() === code.toLowerCase());
  return key ? { code: key, ...DST[key] } : null;
}

// Section: signals
// Each signal: { kind: synthetic | aiEdit | manip | suspect | capture | camera | provenance | art | quality | c2pa, strength: strong | weak, text, src }
function textSignals(text, src) {
  const out = [];
  const t = String(text || "");
  if (!t.trim()) return out;
  const add = (kind, strength, msg) => out.push({ kind, strength, text: msg, src });
  let m;
  for (const mm of t.matchAll(/\b(?:Iptc4xmpExt:)?Digital\s*Source\s*Type\b[^A-Za-z0-9]{0,40}(?:https?:\/\/cv\.iptc\.org\/newscodes\/digitalsourcetype\/)?(\w+)/gi)) {
    const d = dstCode(mm[1]);
    if (d) add(d.kind === "synthetic" ? "synthetic" : d.kind, d.kind === "art" ? "weak" : "strong", `digital source type ${d.text}`);
  }
  for (const code of ["compositeWithTrainedAlgorithmicMedia", "trainedAlgorithmicMedia", "algorithmicMedia", "compositeSynthetic"]) {
    const re = new RegExp(`(?<![A-Za-z])${code}\\b`);
    const mm = re.exec(t);
    if (mm && !negated(t, mm.index, mm[0].length) && !out.some((s) => s.text.includes(code))) add(DST[code].kind, "strong", `digital source type ${DST[code].text}`);
  }
  if ((m = firstMatch(/\b(?:possibly|probably|likely|suspected(?:\s*of\s*being)?|potentially|allegedly|may\s*be|might\s*be|could\s*be)\s*(?:an?\s*)?AI[- ]generated\b/i, t))) add("suspect", "weak", `described as ${quote(sanitize(m[0], 60))}`);
  else if ((m = firstMatch(/\bAI[- ](?:generated|created|made|produced|rendered|art(?:work)?s?)\b|\bgenerated\s*(?:by|with|using)\s*(?:an?\s*)?(?:AI|artificial\s*intelligence|text-to-image|a\s*diffusion\s*model)\b|\btext-to-image\b|\btxt2img\b|\bsynthetic\s*(?:image|photo\w*|media)\b|\bimages?\s*(?:generated|created)\s*(?:by|with)\b/i, t))) add("synthetic", "strong", `described as ${quote(sanitize(m[0], 60))}`);
  const genPhrase = new RegExp(`\\b(?:generated|created|made|produced|rendered|imagined|drawn|designed)\\s+(?:\\w+\\s+){0,3}?(?:with|by|using|in|on|via|through)\\s+(?:the\\s+)?(?:AI\\s+)?(?:model\\s+|tool\\s+)?(${GEN_STRICT})\\b|\\b(${GEN_STRICT})\\s*(?:-|\\s)\\s*(?:generated|output|creation|prompt|render(?:ing)?|image|art(?:work)?)\\b`, "i");
  if ((m = firstMatch(genPhrase, t)) && !/generative\s*fill/i.test(m[0])) add("synthetic", "strong", `made with ${m[1] || m[2]} (${quote(sanitize(m[0], 70))})`);
  if (/\bSteps:\s*\d+,\s*Sampler:/i.test(t) || /\bNegative prompt:/i.test(t)) add("synthetic", "strong", "Stable Diffusion generation parameters (prompt, steps, sampler, seed)");
  if (/"class_type"\s*:\s*"(?:KSampler|CheckpointLoader\w*|CLIPTextEncode|UNETLoader)/.test(t)) add("synthetic", "strong", "ComfyUI workflow nodes");
  if ((m = /\b(?:Software|Creator\s*Tool|CreatorTool|Generator|Claim\s*generator|Software\s*agent|AI\s*system(?:\s*used)?|Tool)\s*[:=]\s*([^\n]{2,120})/i.exec(t)) && GEN_TOOL_RE.test(cutValue(m[1])) && !/generative\s*fill|photoshop/i.test(cutValue(m[1]))) add("synthetic", "strong", `a software field naming the generator ${quote(sanitize(cutValue(m[1]), 60))}`);
  if ((m = firstMatch(EDIT_AI_RE, t))) add("aiEdit", "strong", `described as edited with AI (${quote(sanitize(m[0], 60))})`);
  if ((m = firstMatch(MANIP_RE, t))) add("manip", "strong", `described as ${quote(sanitize(m[0], 60))}`);
  if ((m = firstMatch(/\b(?:PD-algorithm|AI derivative works?)\b/i, t))) add("synthetic", "strong", `Commons template ${m[0]}`);
  // Camera and authorship facts written as fields or prose.
  const genParams = /Steps:\s*\d+|Model hash|Sampler:|ckpt|safetensors/i.test(t);
  const make = genParams ? null : /\b(?:Camera\s*(?:manufacturer|make)|Make)\s*[:=]\s*([^\n]{2,80})/i.exec(t);
  const model = genParams ? null : /\b(?:Camera(?:\s*model)?|Model)\s*[:=]\s*([^\n]{2,80})/i.exec(t);
  if (make || model) add("camera", "strong", `camera ${cameraName(make && cutValue(make[1]), model && cutValue(model[1]))}`);
  else if ((m = /\b(?:taken|shot|captured|photographed)\s+(?:with|on|using|by)\s+(?:an?\s+)?((?:Canon|Nikon|Sony|Fujifilm|Fuji|Olympus|OM System|Panasonic|Leica|Pentax|Ricoh|Hasselblad|Sigma|Samsung|Apple|iPhone|Google Pixel|Pixel|Huawei|Xiaomi|OnePlus|Kodak|Minolta|Konica|GoPro|DJI)(?:\s+[A-Z0-9][\w-]*){0,4})/i.exec(t))) add("camera", "strong", `camera ${sanitize(m[1].replace(/\s+[a-z].*$/, ""), 60)}`);
  if ((m = /\b(?:Date\s*(?:and\s*time\s*)?(?:of\s*)?(?:original|taken|digitized)|DateTimeOriginal|Date\s*taken)\s*[:=]\s*([\d:\- ]{8,19})/i.exec(t))) add("provenance", "weak", `capture date ${sanitize(m[1], 20)}`);
  if ((m = /\b(?:Author|Artist|Photographer|Creator)\s*[:=]\s*([^\n]{2,120})/i.exec(t)) && !/^(?:unknown|n\/a|none|not provided|anonymous)\b/i.test(cutValue(m[1]))) add("provenance", "weak", `author ${sanitize(cutValue(m[1]), 60)}`);
  if ((m = /\bSource\s*[:=]\s*([^\n]{2,120})/i.exec(t))) add("provenance", "weak", `source ${sanitize(cutValue(m[1]), 60)}`);
  else if (/\bown\s*work\b/i.test(t)) add("provenance", "weak", "source: own work");
  if ((m = firstMatch(/\b(?:Featured\s*picture|Quality\s*image|Valued\s*image|Picture\s*of\s*the\s*day)\b/i, t))) add("quality", "weak", `assessment: ${m[0]}`);
  if ((m = firstMatch(/\b(?:C2PA|Content\s*Credentials)\b/i, t))) add("c2pa", "weak", "C2PA Content Credentials mentioned");
  return out;
}

function categorySignals(cats, src) {
  const out = [];
  for (const raw of cats) {
    const c = raw.replace(/^Category:/, "");
    if (/\b(?:possibly|suspected|probably|potentially|likely|unconfirmed)\b.*\bAI\b|\bAI\b.*\b(?:suspected|possibly)\b|\bneeding\s*AI\s*check/i.test(c)) out.push({ kind: "suspect", strength: "weak", text: `category ${quote(c)}`, src });
    else if (/\bnot\s*AI\b|\bnon-AI\b|\bwithout\s*AI\b/i.test(c)) continue;
    else if (/\bAI[- ](?:generated|created|made|art(?:work)?s?\b)|\bgenerated\s*(?:by|with|using)\b|\b(?:images?|videos?|art(?:work)?s?|works|photos?|illustrations?|animations?|portraits?)\s*(?:generated|created|made)\s*(?:by|with|using)\b|\btext-to-image\b|\bPD[- ]algorithm\b|\bAI\s*derivative\b|\bartificial\s*intelligence[- ](?:generated|art)\b/i.test(c) && !/upscal|coloui?ri[sz]|enhanc|restor|retouch/i.test(c)) out.push({ kind: "synthetic", strength: "strong", text: `category ${quote(c)}`, src });
    else if (GEN_STRICT_RE.test(c) && /\b(?:images?|videos?|art(?:works?)?|generated|creations?|outputs?|works|pictures)\b/i.test(c) && !/logos?|screenshots?|company|staff|headquarters|offices?|people|founders?/i.test(c)) out.push({ kind: "synthetic", strength: "strong", text: `category ${quote(c)}`, src });
    else if (EDIT_AI_RE.test(c)) out.push({ kind: "aiEdit", strength: "strong", text: `category ${quote(c)}`, src });
    else if (/\b(?:photo\s*-?\s*montages?|retouched\s*pictures?|manipulated\s*(?:photo\w*|images?)|doctored|digitally\s*(?:altered|manipulated|edited|composited)|composite\s*(?:images?|photo\w*)|fake\s*(?:photo\w*|images?)|hoax|photoshopped|coloui?ri[sz]ed\s*(?:photo\w*|images?|pictures?))\b/i.test(c)) out.push({ kind: "manip", strength: "strong", text: `category ${quote(c)}`, src });
    else if (/^(?:Featured pictures|Quality images|Valued images|Pictures of the day)/i.test(c)) out.push({ kind: "quality", strength: "weak", text: `category ${quote(c)}`, src });
  }
  return out;
}

function templateSignals(templates, src) {
  const out = [];
  for (const raw of templates) {
    const t = raw.replace(/^Template:/, "");
    if (/\//.test(t)) continue; // language and layout subpages repeat their parent
    if (/^(?:PD-algorithm|AI[- ]generated|AI derivative works|AI-?generated image|Generated by AI|AIGC)$/i.test(t)) out.push({ kind: "synthetic", strength: "strong", text: `template {{${t}}}`, src });
    else if (/^(?:Retouched picture|Retouched|Photomontage|Composite|Manipulated|Fake|Colorized|Colourized|AI upscaled|AI-upscaled|Upscaled)$/i.test(t)) out.push({ kind: /upscal/i.test(t) ? "aiEdit" : "manip", strength: "strong", text: `template {{${t}}}`, src });
  }
  return out;
}

function metaSignals(meta, src) {
  const out = [];
  const add = (kind, strength, text) => out.push({ kind, strength, text, src });
  if (!meta) return out;
  const ex = meta.exif || {};
  if (ex.Make || ex.Model) add("camera", "strong", `EXIF camera ${cameraName(ex.Make, ex.Model)}${exifDate(ex.DateTimeOriginal) ? `, taken ${exifDate(ex.DateTimeOriginal)}` : ""}`);
  if (ex.Software) {
    if (GEN_TOOL_RE.test(ex.Software) && !/photoshop|lightroom|generative fill/i.test(ex.Software)) add("synthetic", "strong", `EXIF Software ${quote(sanitize(ex.Software, 60))}`);
    else add("software", "weak", `EXIF Software ${quote(sanitize(ex.Software, 60))}`);
  }
  for (const f of ["ImageDescription", "UserComment", "XPComment", "Artist"]) if (ex[f]) out.push(...textSignals(ex[f], `${src} EXIF ${f}`).filter((s) => ["synthetic", "aiEdit"].includes(s.kind)));
  const x = meta.xmp || {};
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
  for (const v of list(x["Iptc4xmpExt:DigitalSourceType"])) { const d = dstCode(v); if (d) add(d.kind, d.kind === "art" ? "weak" : "strong", `XMP DigitalSourceType ${d.text}`); }
  for (const v of list(x["Iptc4xmpExt:AISystemUsed"])) add("synthetic", "strong", `XMP AISystemUsed ${quote(sanitize(v, 60))}`);
  for (const f of ["xmp:CreatorTool", "stEvt:softwareAgent", "photoshop:Credit", "dc:description", "photoshop:Source"]) {
    for (const v of list(x[f])) {
      if (/generative\s*fill|generative\s*expand|edited\s*with\s*(?:google\s*)?ai/i.test(v)) add("aiEdit", "strong", `XMP ${f} ${quote(sanitize(v, 60))}`);
      else if (/made\s*with\s*(?:google\s*)?ai|ai[- ]generated/i.test(v) || (f !== "dc:description" && GEN_TOOL_RE.test(v) && !/photoshop|lightroom|illustrator|premiere/i.test(v))) add("synthetic", "strong", `XMP ${f} ${quote(sanitize(v, 60))}`);
    }
  }
  if (x["tiff:Make"] || x["tiff:Model"]) if (!ex.Make && !ex.Model) add("camera", "strong", `XMP camera ${sanitize([x["tiff:Make"], x["tiff:Model"]].flat().filter(Boolean).join(" "), 80)}`);
  const c = meta.c2pa;
  if (c) {
    const who = c.claimGenerators[0] ? ` by ${sanitize(c.claimGenerators[0], 60)}` : "";
    const test = c.signers.some((s) => /C2PA Test/i.test(s)) ? " (signed with a C2PA test certificate)" : "";
    add("c2pa", "weak", `C2PA manifest present${who}${test}; signature not verified`);
    for (const v of c.digitalSourceTypes) { const d = dstCode(v); if (d) add(d.kind, d.kind === "art" ? "weak" : "strong", `C2PA digital source type ${d.text}`); }
    for (const g of [...c.claimGenerators, ...c.softwareAgents]) if (GEN_TOOL_RE.test(g) && !/photoshop|lightroom|generative fill/i.test(g)) add("synthetic", "strong", `C2PA generator ${quote(sanitize(g, 60))}`);
    for (const g of c.softwareAgents) if (/generative\s*fill|firefly/i.test(g) && /photoshop/i.test(c.claimGenerators.join(" ") + g)) add("aiEdit", "strong", `C2PA software agent ${quote(sanitize(g, 60))}`);
    if (c.actions.includes("c2pa.placed")) add("manip", "strong", "C2PA action c2pa.placed (an ingredient was composited in)");
    if (c.actions.includes("c2pa.removed")) add("manip", "weak", "C2PA action c2pa.removed");
    if (c.actions.length) add("c2paActions", "weak", `C2PA actions ${c.actions.slice(0, 6).join(", ")}${c.ingredients ? ` with ${c.ingredients} ingredient${c.ingredients > 1 ? "s" : ""}` : ""}`);
  }
  const pt = meta.pngText || {};
  const keys = Object.keys(pt);
  if (pt.parameters && /Steps:\s*\d+|Sampler:|Seed:|Negative prompt:/i.test(pt.parameters)) {
    const settings = /Steps:\s*\d+,\s*Sampler:\s*[^,]+/.exec(pt.parameters);
    add("synthetic", "strong", `PNG text chunk "parameters" with Stable Diffusion settings${settings ? ` (${settings[0]})` : ""}`);
  }
  if ((pt.prompt && /"class_type"|"inputs"/.test(pt.prompt)) || (pt.workflow && /"nodes"/.test(pt.workflow))) add("synthetic", "strong", "PNG text chunks \"prompt\" and \"workflow\" with a ComfyUI graph");
  for (const k of ["invokeai_metadata", "sd-metadata", "Dream", "fooocus_scheme", "generation_data", "AIGC", "aigc"]) if (pt[k] != null) add("synthetic", "strong", `PNG text chunk ${quote(k)} written by an image generator`);
  if (pt.Software && GEN_TOOL_RE.test(pt.Software)) add("synthetic", "strong", `PNG Software ${quote(sanitize(pt.Software, 60))}`);
  if (pt.Description && /Job ID:/i.test(pt.Description)) add("synthetic", "strong", "PNG Description with a Midjourney job id");
  if (pt.Comment && /"(?:steps|sampler|n_samples|uc|seed)"\s*:/.test(pt.Comment)) add("synthetic", "strong", "PNG Comment with generator settings (NovelAI style)");
  for (const k of keys) if (/^(?:Comment|Description|Title|Author|Source)$/.test(k)) out.push(...textSignals(pt[k], `${src} PNG ${k}`).filter((s) => ["synthetic", "aiEdit"].includes(s.kind) && !out.some((o) => o.kind === s.kind)));
  for (const cm of meta.comments || []) out.push(...textSignals(cm, `${src} JPEG comment`).filter((s) => ["synthetic", "aiEdit"].includes(s.kind)));
  return out;
}

// Section: verdict rules
function decide(signals, ctx) {
  const has = (kind, strength) => signals.filter((s) => s.kind === kind && (!strength || s.strength === strength));
  const synth = has("synthetic", "strong"), aiEdit = has("aiEdit", "strong"), manip = has("manip", "strong");
  const camera = has("camera"), capture = has("capture", "strong"), suspect = has("suspect");
  const prov = has("provenance"), quality = has("quality"), art = has("art");
  if (synth.length && !(aiEdit.length && camera.length && !synth.some((s) => /trainedAlgorithmicMedia \(|algorithmicMedia \(/.test(s.text)))) {
    const srcs = new Set(synth.map((s) => s.src));
    // Most specific first: a named generator, then metadata, then generic AI categories.
    const score = (s) => (GEN_STRICT_RE.test(s.text) ? 0 : /^category|^template/.test(s.text) ? 2 : 1);
    synth.sort((a, b) => score(a) - score(b));
    return { verdict: "Synthetic", confidence: srcs.size >= 2 || synth.length >= 2 ? 0.95 : 0.88, basis: synth };
  }
  if (aiEdit.length) return { verdict: "Manipulated", confidence: 0.85, basis: aiEdit, what: "ai" };
  if (manip.length) return { verdict: "Manipulated", confidence: manip.some((s) => /category|template|source type/.test(s.text)) ? 0.85 : 0.75, basis: manip, what: "human" };
  if (suspect.length) return { verdict: "Likely manipulated", confidence: 0.5, basis: suspect, what: "suspect" };
  if (has("manip", "weak").length) return { verdict: "Likely manipulated", confidence: 0.5, basis: has("manip", "weak") };
  const page = ctx.wiki || ctx.snapshotPage;
  if (capture.length && (page || ctx.snapshot || camera.length)) return { verdict: "Authentic", confidence: 0.85, basis: [...capture, ...camera] };
  if (camera.length && (page || (ctx.snapshot && prov.length))) return { verdict: "Authentic", confidence: ctx.wiki ? 0.85 : 0.75, basis: [...camera, ...prov.slice(0, 2)] };
  if (capture.length) return { verdict: "Likely authentic", confidence: 0.7, basis: capture };
  if (camera.length) return { verdict: "Likely authentic", confidence: 0.65, basis: camera };
  if (page && (prov.length || quality.length || art.length)) return { verdict: "Likely authentic", confidence: 0.6, basis: [...prov, ...quality, ...art].slice(0, 3) };
  if (art.length) return { verdict: "Likely authentic", confidence: 0.55, basis: art };
  if (ctx.snapshot && prov.length) return { verdict: "Likely authentic", confidence: 0.55, basis: prov };
  return { verdict: "Inconclusive", confidence: ctx.unreachable ? 0.15 : 0.3, basis: [] };
}

// Section: inputs
function urlsIn(text) {
  // Vocabulary and license URLs (IPTC codes, XMP namespaces, Creative Commons) are data, not the media to check.
  return [...String(text || "").matchAll(/https?:\/\/[^\s<>"'`]+/g)].map((m) => m[0].replace(/[).,;:!?\]]+$/, ""))
    .filter((u) => !/^https?:\/\/(?:cv\.iptc\.org|ns\.adobe\.com|(?:www\.)?w3\.org|purl\.org|schema\.org|creativecommons\.org|c2pa\.org\/specifications|iptc\.org\/std)\b/i.test(u));
}

function wikiTarget(u) {
  let url;
  try { url = new URL(u); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const path = decodeURIComponent(url.pathname);
  let m;
  if (/(^|\.)upload\.wikimedia\.org$|(^|\.)thumb\.wikimedia\.org$/.test(host) && (m = /^\/(\w+)\/([\w-]+)\/(?:thumb\/|archive\/)?[0-9a-f]\/[0-9a-f]{2}\/(?:\d{14}!)?([^/]+)/.exec(path))) {
    const api = m[2] === "commons" ? "https://commons.wikimedia.org/w/api.php" : `https://${m[2]}.${m[1] === "wikipedia" ? "wikipedia" : m[1]}.org/w/api.php`;
    return { api, title: `File:${m[3]}`, direct: true };
  }
  if (/(^|\.)(?:commons\.(?:m\.)?wikimedia\.org|[\w-]+\.(?:m\.)?wikipedia\.org|[\w-]+\.wiki(?:books|source|voyage|news|quote)\.org|www\.wikidata\.org)$/.test(host)) {
    const base = host.replace(".m.", ".");
    const api = `https://${base}/w/api.php`;
    const title = url.searchParams.get("title") || ((m = /^\/wiki\/(.+)$/.exec(path)) ? m[1] : null);
    const curid = url.searchParams.get("curid");
    if (title && (m = /^Special:(?:FilePath|Redirect\/file)\/(.+)$/i.exec(title))) return { api, title: `File:${m[1]}` };
    if (title && /^[^:]+:.+\.[a-z0-9]{2,5}$/i.test(title)) return { api, title: title.replace(/_/g, " ") };
    if (curid) return { api, pageid: curid };
    if (url.hash && (m = /^#\/media\/(.+)$/.exec(decodeURIComponent(url.hash)))) return { api, title: m[1] };
  }
  return null;
}

// Snapshot or metadata excerpt carried in the question, with the ask itself removed.
function questionData(question) {
  let t = String(question || "");
  const fieldRe = /^[\s>*•-]*(?:Categor(?:y|ies)|Author|Artist|Photographer|Source|Date(?:\s*taken)?|Description|Licen[cs](?:e|ing)|Permission|Camera(?:\s*(?:model|make|manufacturer))?|Make|Model|Software|Digital\s*Source\s*Type|DigitalSourceType|Iptc4xmpExt:DigitalSourceType|Credit|Upload(?:ed|er|\s*date)|Templates?|EXIF|XMP|C2PA|Content\s*Credentials|parameters|Prompt|Negative\s*prompt|Generator|Created\s*with|Claim\s*generator|Actions?|Title|File|Assessment|Other\s*versions|Summary|Notes?)\s*[:=]/gim;
  const fields = (t.match(fieldRe) || []).length;
  const cue = /\bsnapshot\b|\bas\s*of\s*\d{4}|\barchived\b|\bcaptured\s*on\b|\bretrieved\s*(?:on)?\b|\bfile\s*page\b[^.?]{0,40}\b(?:said|says|showed|shows|read|reads|lists?|listed|records?|recorded|states?|stated|notes?|noted|includes?|included)\b|\bmetadata\b[^.?]{0,30}\b(?:shows?|showed|reads?|read|lists?|listed|dump|contains?|contained|includes?|records?)\b|\bexiftool\b|\baccording\s*to\s*(?:the|its)\s*(?:file\s*page|metadata|description|exif|xmp)\b|\b(?:the|its)\s*(?:file\s*page|description\s*page|commons\s*page|upload)\b[^.?]{0,40}\b(?:category|categories|template|author|source|camera)\b|\b(?:exif|xmp|c2pa|iptc)\b[^.?]{0,40}\b(?:shows?|lists?|reads?|records?|says?|contains?|indicates?|field|tag|data|reports?)\b|\bcateg(?:ory|ories|orized|orised)\b|\b(?:exif|xmp|c2pa|iptc|metadata)\s*(?:excerpt|dump|extract|output|readout|block|record|fields?|tags?)\b|DigitalSourceType|Iptc4xmpExt|xmp:CreatorTool|tiff:Make|claim_generator|c2pa\.actions|\b(?:tEXt|iTXt|zTXt)\b|\btext\s*chunk|\bPNG\s*(?:text|metadata|chunk)|\bEXIF\b|\bXMP\b|\bC2PA\b|Content\s*Credentials|\bIPTC\b|\bmetadata\b/i.test(t);
  if (fields < 2 && !cue) return null;
  const strong = fields >= 1 || /\bsnapshot\b|\bas\s*of\s*\d|\barchived\b|\bcaptured\s*on\b|\bretrieved\b|\bexcerpt\b|\bdump\b|\breadout\b|\b(?:shows|reads|lists|records|contains|says)\s*:|\bthe\s*following\b|\bbelow\b|\b(?:file|commons|description|wiki)\s*page\b[^.?]{0,40}\b(?:said|says|showed|shows|lists?|listed|records?|recorded|states?|stated|places?|placed|puts?)\b|\bCategory:\s*\S/i.test(t);
  const date = /\b(?:snapshot|as\s*of|archived|captured|retrieved|dated|taken\s*on)\b[^0-9]{0,20}(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Z][a-z]+\s+\d{4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/i.exec(t);
  // Drop option lists and the ask, keep the data.
  const label = "(?:likely\\s+)?(?:authentic|manipulated|synthetic|inconclusive)";
  t = t.replace(new RegExp(`["']?${label}["']?(?:\\s*(?:,|/|\\bor\\b|\\|)\\s*["']?${label}["']?){1,6}`, "gi"), " ");
  t = t.replace(/\b(?:is|was|does|did|has|could|can)\s+(?:this|the|it|that)\b[^?,.]*?\b(?:AI[- ]generated|authentic|real|fake|manipulated|synthetic|edited|genuine|altered|doctored|retouched|photoshopped|composite|original)\b[^?,.;]*\??/gi, " ");
  t = t.replace(/\b(?:determine|decide|assess|classify|judge|tell\s*me|check|verify|evaluate|say)\s+(?:whether|if|how|the)\b[^.?\n]*[.?]?/gi, " ");
  t = t.replace(/\b(?:answer|reply|respond|return)\s+(?:with|using)\b[^.?\n]*[.?]?/gi, " ");
  t = t.replace(/\b(?:verdict|classification)\s*[:=]?\s*\??/gi, " ");
  // Hearsay about the file is a claim to test, not evidence.
  t = t.replace(/\b(?:people|they|some|many|users|someone|critics|others|commenters|it\s*is|it's)\s+(?:say|said|says|claim|claimed|claims|think|thought|believe|suspect|suspected|allege|alleged|rumou?red)\b[^.?\n]*[.?]?/gi, " ");
  t = t.replace(/\b(?:allegedly|supposedly|reportedly|viral|claimed\s*to\s*be|said\s*to\s*be)\b[^.?\n]*[.?]?/gi, " ");
  return { text: t, date: date ? date[1] : null, fields, strong };
}

async function fetchBytes(url, { max = MAX_BYTES, timeout = 12000 } = {}) {
  const res = await http(url, { timeout, accept: "image/*,video/*,*/*;q=0.8", headers: { range: `bytes=0-${max - 1}` } });
  const out = { status: res.status, contentType: res.headers.get("content-type") || "", finalUrl: res.url || url, buf: Buffer.alloc(0), truncated: false };
  if (!res.ok) { try { await res.body?.cancel(); } catch { /* ignore */ } return out; }
  const chunks = [];
  let total = 0;
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.length;
      if (total >= max) { out.truncated = true; break; }
      if (total > 4096 && chunks[0][0] === 0xff && chunks[0][1] === 0xd8 && jpegHeaderDone(Buffer.concat(chunks))) { out.truncated = true; break; }
    }
  } finally { try { await reader.cancel(); } catch { /* ignore */ } }
  out.buf = Buffer.concat(chunks).subarray(0, max);
  return out;
}

// True once the JPEG reaches its image data (all metadata segments come before it).
function jpegHeaderDone(b) {
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return false;
    const mk = b[p + 1];
    if (mk === 0xda) return true;
    if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { p += 2; continue; }
    p += 2 + b.readUInt16BE(p + 2);
  }
  return false;
}

async function wikiInfo(target) {
  const qs = new URLSearchParams({ action: "query", format: "json", formatversion: "2", redirects: "1", prop: "imageinfo|categories|templates|revisions", iiprop: "url|size|mime|extmetadata|commonmetadata|timestamp|user|sha1", iiextmetadatafilter: "DateTime|DateTimeOriginal|ImageDescription|Artist|Credit|LicenseShortName|Categories|Assessments|ObjectName|Copyrighted", cllimit: "max", tllimit: "max", tlnamespace: "10", rvprop: "content", rvslots: "main" });
  if (target.pageid) qs.set("pageids", target.pageid); else qs.set("titles", target.title);
  const res = await http(`${target.api}?${qs}`, { timeout: 9000 });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(target.api).host}`);
  const d = await res.json();
  const page = d?.query?.pages?.[0];
  if (!page) return { missing: true, title: target.title };
  if (page.imagerepository === "shared" && !/commons\.wikimedia\.org/.test(target.api)) return wikiInfo({ api: "https://commons.wikimedia.org/w/api.php", title: page.title });
  const ii = page.imageinfo?.[0] || null;
  if (page.missing && !ii) return { missing: true, title: page.title || target.title, api: target.api };
  const em = ii?.extmetadata || {};
  const cm = Object.fromEntries((ii?.commonmetadata || []).map((x) => [x.name, x.value]));
  const wikitext = String(page.revisions?.[0]?.slots?.main?.content || "");
  return {
    title: page.title, api: target.api, pageUrl: ii?.descriptionurl || `https://${new URL(target.api).host}/wiki/${encodeURIComponent(page.title.replace(/ /g, "_"))}`,
    fileUrl: ii?.url ? ii.url.replace(/\?utm_[^#]*$/, "") : null, mime: ii?.mime, size: ii?.size, width: ii?.width, height: ii?.height,
    uploaded: ii?.timestamp, uploader: ii?.user,
    categories: (page.categories || []).map((c) => c.title), templates: (page.templates || []).map((x) => x.title),
    artist: sanitize(em.Artist?.value, 120), credit: sanitize(em.Credit?.value, 160), description: sanitize(em.ImageDescription?.value, 400),
    dateOriginal: sanitize(em.DateTimeOriginal?.value, 40), license: sanitize(em.LicenseShortName?.value, 40), assessments: sanitize(em.Assessments?.value, 80),
    exif: { Make: typeof cm.Make === "string" ? cm.Make : null, Model: typeof cm.Model === "string" ? cm.Model : null, Software: typeof cm.Software === "string" ? cm.Software : null, DateTimeOriginal: typeof cm.DateTimeOriginal === "string" ? cm.DateTimeOriginal : null },
    wikitext: wikitext.slice(0, 8000),
  };
}

// Description text of a file page without category links, templates and license boilerplate.
function descriptionText(w) {
  const wt = w.wikitext
    .replace(/\[\[Category:[^\]]*\]\]/gi, " ")
    .replace(/==\s*\{\{int:license-header\}\}\s*==[\s\S]*$/i, " ")
    .replace(/\{\{(?:self|cc-[^}]*|gfdl[^}]*|pd-[^}]*|license[^}]*)\}\}/gi, " ");
  return `${w.description}\n${wt}`;
}

// Section: answer
function joinList(xs) { return xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`; }

function buildAnswer(d, ctx) {
  const subj = ctx.snapshot ? `the file${ctx.wiki?.title ? ` ${ctx.wiki.title}` : ""} as described in the ${ctx.snapshotDate ? `${ctx.snapshotDate} ` : ""}snapshot in the question`
    : ctx.wiki && !ctx.wiki.missing ? `${ctx.wiki.title} on ${/commons/.test(ctx.wiki.api) ? "Wikimedia Commons" : new URL(ctx.wiki.api).host}`
    : ctx.url ? `the file at ${ctx.host}` : "the media";
  // Group Commons categories into one phrase: the categories "A", "B" and "C".
  const cats = d.basis.filter((s) => /^category "/.test(s.text)).map((s) => s.text.replace(/^category /, ""));
  const tpls = d.basis.filter((s) => /^template \{\{/.test(s.text)).map((s) => s.text.replace(/^template /, ""));
  const rest = d.basis.filter((s) => !/^category "|^template \{\{/.test(s.text)).map((s) => s.text);
  const onPage = ctx.snapshot ? "" : ctx.wiki ? " on its file page" : "";
  const reasons = [
    ...(cats.length ? [`the ${cats.length > 1 ? "categories" : "category"} ${joinList(cats.slice(0, 3))}${tpls.length ? "" : onPage}`] : []),
    ...(tpls.length ? [`the ${tpls.length > 1 ? "templates" : "template"} ${joinList(tpls.slice(0, 2))}${onPage}`] : []),
    ...rest,
  ].slice(0, 3);
  const r = joinList(reasons);
  const facts = [];
  if (ctx.wiki && !ctx.wiki.missing) {
    if (ctx.wiki.artist && !/^unknown|not provided|anonymous/i.test(ctx.wiki.artist)) facts.push(`author ${ctx.wiki.artist}`);
    if (ctx.wiki.dateOriginal) facts.push(`creation date ${ctx.wiki.dateOriginal.replace(/ \d\d:\d\d(:\d\d)?$/, "")}`);
    if (ctx.wiki.uploaded) facts.push(`upload date ${ctx.wiki.uploaded.slice(0, 10)}`);
  }
  let s1;
  switch (d.verdict) {
    case "Synthetic": s1 = `Synthetic: ${subj} is ${d.basis.every((s) => /algorithmicMedia \(created purely/.test(s.text)) ? "computer-generated" : "AI-generated"}, shown by ${r}.`; break;
    case "Manipulated": s1 = d.what === "ai" ? `Manipulated: ${subj} is an edited image with AI-generated changes, shown by ${r}.` : `Manipulated: ${subj} is an altered or composite image, not an unedited original, shown by ${r}.`; break;
    case "Likely manipulated": s1 = d.what === "suspect" ? `Likely manipulated: ${subj} is suspected to be AI-generated or altered (${r}), but no firm provenance or metadata confirms it.` : `Likely manipulated: ${subj} shows signs of alteration (${r}), but no firm provenance confirms it.`; break;
    case "Authentic": s1 = `Authentic: ${subj} is a genuine capture, shown by ${r}, with no AI-generation or manipulation markers in its ${ctx.snapshot ? "snapshot" : "categories, templates or metadata"}.`; break;
    case "Likely authentic": s1 = `Likely authentic: ${subj} has ${r || "documented provenance"} and no AI-generation or manipulation markers, but no camera or signed capture record confirms it.`; break;
    default: {
      if (ctx.noInput) { s1 = "Inconclusive: the question gives no media URL, file name or metadata snapshot to check, so the authenticity of the media cannot be determined."; break; }
      if (ctx.wikiMissing) { s1 = `Inconclusive: ${ctx.wikiMissing} does not exist on ${ctx.wikiHost} (deleted or never uploaded), so there is no file page or file to judge.`; break; }
      if (ctx.unreachable) { s1 = `Inconclusive: ${subj} could not be retrieved (${ctx.unreachable}) and the question carries no snapshot, so its authenticity cannot be determined.`; break; }
      const m = ctx.meta || {};
      const found = [], missing = [];
      if (m.c2pa) found.push(`a C2PA manifest${m.c2pa.actions?.length ? ` recording ${joinList(m.c2pa.actions.slice(0, 3))}` : ""} whose signature was not verified`); else missing.push("C2PA manifest");
      if (m.exif?.Software) found.push(`EXIF Software ${quote(sanitize(m.exif.Software, 40))}`);
      if (!(m.exif?.Make || m.exif?.Model)) missing.push("camera EXIF");
      if (!m.xmp?.["Iptc4xmpExt:DigitalSourceType"]) missing.push("XMP source type");
      missing.push("generator text");
      const orList = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`);
      s1 = `Inconclusive: ${subj} ${found.length ? `carries ${joinList(found)}, but it has` : "has"} no ${orList(missing)}${ctx.wiki ? "" : " and is not on Wikimedia Commons"}, so it cannot be shown to be authentic, edited or AI-generated.`;
    }
  }
  if (d.verdict === "Likely authentic" && d.basis.some((s) => s.kind === "camera")) s1 = `Likely authentic: ${subj} carries ${r} and no AI-generation or editing markers, but it has no verified provenance record.`;
  const s2 = facts.length && !ctx.snapshot ? `The file page records ${joinList(facts)}.` : "";
  return (s1 + (s2 ? " " + s2 : "")).replace(/\s+/g, " ");
}

export async function handle(params = {}) {
  const question = questionOf(params);
  const started = Date.now();
  const evidence = [];
  const sources = [];
  const signals = [];
  const ctx = { url: null, host: null, wiki: null, snapshot: false, snapshotDate: null, unreachable: null };
  try {
    const fromQ = urlsIn(question);
    const param = String(params.media_url || params.url || "").trim();
    const paramOk = /^https?:\/\//i.test(param);
    ctx.url = fromQ.find((u) => wikiTarget(u) || /\.(?:jpe?g|png|webp|gif|tiff?|heic|avif|mp4|mov|webm|svg)(?:$|[?#])/i.test(u)) || (paramOk ? param : fromQ[0]) || null;
    if (paramOk && fromQ.length && !fromQ.includes(param) && fromQ[0] !== ctx.url) ctx.url = fromQ[0];
    if (ctx.url) { try { ctx.host = new URL(ctx.url).hostname; } catch { ctx.url = null; } }
    let target = ctx.url ? wikiTarget(ctx.url) : null;
    if (!target) {
      const fm = /\bFile:([^\n|\]]+?\.(?:jpe?g|png|gif|svg|webp|tiff?|webm|ogv|mp4|pdf))\b/i.exec(question);
      if (fm) target = { api: "https://commons.wikimedia.org/w/api.php", title: `File:${fm[1]}` };
    }

    // 1. Data carried in the question.
    const qd = questionData(question);
    if (qd) {
      const clean = (c) => c.replace(/^["'\s]+|["'.\s]+$/g, "");
      const inline = [...qd.text.matchAll(/\bCategory:\s*([^\n|\]";,]+?)(?=\s*(?:[|\]\n;",]|\s+and\s+|\s+or\s+|\.\s|\.$|$))/gi)].map((m) => clean(m[1]));
      const catLine = /\bCategor(?:y|ies)\s*[:=]\s*([^\n]+?)(?=\.\s|\.$|\n|$)/i.exec(qd.text);
      const lineCats = catLine ? catLine[1].split(/\s*[|;,]\s*|\s{2,}/).map(clean) : [];
      const catSignals = categorySignals([...inline, ...lineCats].filter(Boolean), "question");
      const kindsFromCats = new Set(catSignals.map((x) => x.kind));
      const qs = [...textSignals(qd.text, "question").filter((x) => !(kindsFromCats.has(x.kind) && /^described as/.test(x.text))), ...catSignals];
      const decisive = qs.filter((s) => ["synthetic", "aiEdit", "manip", "camera", "capture", "suspect"].includes(s.kind));
      if ((decisive.length || qd.fields >= 2) && (qd.strong || (!ctx.url && !target))) {
        ctx.snapshot = true;
        ctx.snapshotDate = qd.date;
        ctx.snapshotPage = /file\s*page|commons|wikipedia|description\s*page|upload(?:ed|er)\b/i.test(question);
        signals.push(...dedupe(qs));
        evidence.push(`Question carries ${qd.date ? `a snapshot dated ${qd.date}` : "its own file page or metadata excerpt"}, used as the authoritative record`);
        sources.push("snapshot in the question");
      }
    }

    // 2. Live provenance when the question does not settle it.
    const settled = ctx.snapshot && signals.some((s) => ["synthetic", "aiEdit", "manip", "camera", "capture"].includes(s.kind) && s.strength === "strong");
    if (!settled && (target || ctx.url)) {
      // A direct original file URL is read in parallel with the file page; a thumbnail or a page URL waits for the original's URL.
      const directOk = ctx.url && (!target || (target.direct && !/\/thumb\//.test(ctx.url)));
      const [wiki, direct] = await Promise.all([
        target ? wikiInfo(target).catch((e) => ({ error: String(e.message || e) })) : null,
        directOk ? fetchBytes(ctx.url).catch((e) => ({ error: String(e?.cause?.code || e?.name || e?.message || e) })) : null,
      ]);
      let bytes = direct;
      if (wiki && !wiki.error && !wiki.missing) {
        ctx.wiki = wiki;
        sources.push(wiki.pageUrl);
        const w = [];
        w.push(...categorySignals(wiki.categories, "Commons file page"));
        w.push(...templateSignals(wiki.templates, "Commons file page"));
        w.push(...textSignals(descriptionText(wiki), "Commons description").filter((s) => ["synthetic", "aiEdit", "manip", "suspect"].includes(s.kind)));
        if (wiki.exif.Make || wiki.exif.Model) w.push({ kind: "camera", strength: "strong", text: `EXIF camera ${cameraName(wiki.exif.Make, wiki.exif.Model)}${exifDate(wiki.exif.DateTimeOriginal) ? `, taken ${exifDate(wiki.exif.DateTimeOriginal)}` : ""}`, src: "Commons EXIF" });
        if (wiki.artist) w.push({ kind: "provenance", strength: "weak", text: `author ${wiki.artist}`, src: "Commons file page" });
        if (/own work/i.test(wiki.credit)) w.push({ kind: "provenance", strength: "weak", text: "source: own work of the uploader", src: "Commons file page" });
        else if (wiki.credit) w.push({ kind: "provenance", strength: "weak", text: `source ${wiki.credit}`, src: "Commons file page" });
        if (wiki.assessments) w.push({ kind: "quality", strength: "weak", text: `assessment ${wiki.assessments}`, src: "Commons file page" });
        signals.push(...dedupe(w));
        evidence.push(`Wikimedia file page ${wiki.title}: ${wiki.categories.length} categories${wiki.artist ? `, author ${wiki.artist}` : ""}${wiki.uploaded ? `, uploaded ${wiki.uploaded.slice(0, 10)} by ${wiki.uploader}` : ""}${wiki.license ? `, license ${wiki.license}` : ""}`);
        const flagged = wiki.categories.map((c) => c.replace(/^Category:/, "")).filter((c) => categorySignals([c], "").length).slice(0, 5);
        if (flagged.length) evidence.push(`Relevant categories: ${flagged.join("; ")}`);
        if (wiki.fileUrl && (!bytes || bytes.error || bytes.status >= 400 || !bytes.buf?.length)) {
          bytes = await fetchBytes(wiki.fileUrl).catch((e) => ({ error: String(e?.cause?.code || e?.message || e) }));
          if (bytes && !bytes.error && bytes.status < 400) sources.push(wiki.fileUrl);
        } else if (bytes && !bytes.error && bytes.status < 400) sources.push(ctx.url);
      } else if (wiki?.missing) {
        evidence.push(`No file named ${wiki.title} exists on ${new URL(target.api).host} (deleted or never uploaded)`);
        ctx.wikiMissing = wiki.title;
        ctx.wikiHost = /commons/.test(target.api) ? "Wikimedia Commons" : new URL(target.api).host;
      } else if (wiki?.error) evidence.push(`MediaWiki API failed: ${wiki.error}`);

      if (!ctx.wiki && !bytes && ctx.url && /\/thumb\//.test(ctx.url)) bytes = await fetchBytes(ctx.url).catch((e) => ({ error: String(e?.cause?.code || e?.message || e) }));
      if (bytes && !bytes.error && bytes.status < 400 && bytes.buf.length) {
        let meta = parseMedia(bytes.buf);
        if (meta.format === "html" && !ctx.wiki) {
          const html = bytes.buf.toString("utf8");
          const og = /<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]+content=["']([^"']+)["']/i.exec(html) || /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:image|twitter:image)["']/i.exec(html);
          if (og) {
            const img = new URL(og[1].replace(/&amp;/g, "&"), bytes.finalUrl).href;
            evidence.push(`The URL is a web page; its og:image ${img} was checked instead`);
            const b2 = await fetchBytes(img).catch(() => null);
            if (b2 && b2.status < 400 && b2.buf.length) { meta = parseMedia(b2.buf); sources.push(img); }
          } else evidence.push("The URL is a web page without an og:image, so no file bytes could be read");
        }
        if (meta.format !== "html") {
          if (!ctx.wiki) sources.push(bytes.finalUrl || ctx.url);
          signals.push(...dedupe(metaSignals(meta, "file bytes")));
          evidence.push(metaSummary(meta, bytes));
        }
        ctx.meta = meta;
      } else if (bytes) {
        const why = bytes.error ? bytes.error : `HTTP ${bytes.status}`;
        if (!ctx.wiki) ctx.unreachable = why;
        evidence.push(`File download failed (${why})${ctx.wiki ? "; the file page was still read" : ""}`);
      }
      if (ctx.meta || ctx.wiki) ctx.wikiMissing = null;
      if (!ctx.wiki && !ctx.meta && !ctx.wikiMissing && !ctx.unreachable) ctx.unreachable = wiki?.error ? `the MediaWiki API failed: ${wiki.error}` : "no readable file was returned";
    } else if (!settled && !ctx.url && !target && !ctx.snapshot) {
      ctx.unreachable = "no media URL was given";
      ctx.noInput = true;
    }

    const d = decide(dedupe(signals), { wiki: Boolean(ctx.wiki), snapshot: ctx.snapshot, snapshotPage: ctx.snapshotPage, unreachable: ctx.unreachable });
    const answer = buildAnswer(d, ctx);
    const evid = [...d.basis.map((s) => `${capitalize(s.text)} (${s.src})`), ...evidence].filter((v, i, a) => a.indexOf(v) === i).slice(0, 10);
    const other = dedupe(signals).filter((s) => !d.basis.includes(s) && ["camera", "software", "c2pa", "c2paActions", "provenance"].includes(s.kind)).map((s) => `${capitalize(s.text)} (${s.src})`);
    for (const o of other) if (evid.length < 12 && !evid.includes(o)) evid.push(o);
    return {
      answer,
      verdict: d.verdict,
      confidence: d.confidence,
      evidence: evid,
      summary: summaryText(d, ctx, signals),
      reason: d.basis.length ? `Verdict from ${[...new Set(d.basis.map((s) => s.src))].join(" and ")}: ${d.basis.slice(0, 2).map((s) => s.text).join("; ")}.` : `No provenance or metadata signal was found${ctx.unreachable ? ` because the file could not be retrieved (${ctx.unreachable})` : ""}.`,
      sources: [...new Set(sources.filter(Boolean))],
      as_of: nowIso(),
      media_url: ctx.url,
      ...(ctx.wiki ? { file_page: ctx.wiki.pageUrl } : {}),
      ...(ctx.meta ? { metadata: compactMeta(ctx.meta) } : {}),
      elapsed_ms: Date.now() - started,
    };
  } catch (e) {
    return {
      answer: "Inconclusive: the provenance check failed before any evidence could be read, so the authenticity of the media cannot be determined.",
      verdict: "Inconclusive", confidence: 0.1, evidence: [`Error: ${String(e?.message || e).slice(0, 160)}`], summary: "The check stopped with an internal error.",
      reason: "Internal error during the provenance check.", sources, as_of: nowIso(), media_url: ctx.url,
    };
  }
}

function dedupe(list) {
  const seen = new Set();
  return list.filter((s) => { const k = `${s.kind}|${s.text.toLowerCase()}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

function metaSummary(meta, bytes) {
  const parts = [`File bytes read: ${meta.format.toUpperCase()}, ${meta.width && meta.height ? `${meta.width}x${meta.height}, ` : ""}${Math.round(bytes.buf.length / 1024)} KB${bytes.truncated ? " read from the start of the file" : ""}`];
  const ex = meta.exif;
  parts.push(ex ? `EXIF ${cameraName(ex.Make, ex.Model) || "without camera fields"}${ex.Software ? `, Software ${ex.Software}` : ""}${exifDate(ex.DateTimeOriginal) ? `, taken ${exifDate(ex.DateTimeOriginal)}` : ""}` : "no EXIF");
  const dst = meta.xmp?.["Iptc4xmpExt:DigitalSourceType"];
  parts.push(meta.xmp ? `XMP${dst ? ` DigitalSourceType ${[dst].flat().join(", ")}` : " without DigitalSourceType"}` : "no XMP");
  parts.push(meta.c2pa ? `C2PA manifest${meta.c2pa.claimGenerators[0] ? ` from ${meta.c2pa.claimGenerators[0]}` : ""}` : "no C2PA manifest");
  if (meta.pngText) parts.push(`PNG text chunks: ${Object.keys(meta.pngText).slice(0, 6).join(", ")}`);
  return parts.join("; ");
}

function compactMeta(meta) {
  return {
    format: meta.format, width: meta.width, height: meta.height,
    exif: meta.exif ? Object.fromEntries(Object.entries(meta.exif).filter(([k]) => ["Make", "Model", "Software", "DateTimeOriginal", "LensModel", "Artist", "GPS"].includes(k))) : null,
    xmp_digital_source_type: meta.xmp?.["Iptc4xmpExt:DigitalSourceType"] || null,
    xmp_creator_tool: meta.xmp?.["xmp:CreatorTool"] || null,
    c2pa: meta.c2pa ? { claim_generators: meta.c2pa.claimGenerators.slice(0, 3), actions: meta.c2pa.actions.slice(0, 8), digital_source_types: meta.c2pa.digitalSourceTypes, signers: meta.c2pa.signers.filter((s) => s.startsWith("O=")).slice(0, 3) } : null,
    png_text_keys: meta.pngText ? Object.keys(meta.pngText).slice(0, 12) : null,
  };
}

function summaryText(d, ctx, signals) {
  const parts = [];
  if (ctx.snapshot) parts.push(`The question carries ${ctx.snapshotDate ? `a snapshot dated ${ctx.snapshotDate}` : "its own file page or metadata excerpt"}, which was read as the record.`);
  if (ctx.wiki) parts.push(`${ctx.wiki.title} has ${ctx.wiki.categories.length} categories${ctx.wiki.artist ? `, author ${ctx.wiki.artist}` : ""}${ctx.wiki.license ? ` and license ${ctx.wiki.license}` : ""}.`);
  if (ctx.meta && ctx.meta.format !== "html") {
    const m = ctx.meta;
    parts.push(`The file is a ${m.format.toUpperCase()}${m.exif?.Make || m.exif?.Model ? ` with camera EXIF (${cameraName(m.exif.Make, m.exif.Model)})` : " without camera EXIF"}${m.c2pa ? ", with a C2PA manifest whose signature was not verified" : ", without a C2PA manifest"}${m.pngText ? `, with PNG text chunks ${Object.keys(m.pngText).slice(0, 4).join(", ")}` : ""}.`);
  }
  if (ctx.unreachable) parts.push(`The file could not be retrieved (${ctx.unreachable}).`);
  parts.push(`Verdict ${d.verdict}${d.basis.length ? ` rests on ${d.basis.slice(0, 3).map((s) => s.text).join("; ")}` : " because no firm signal was found"}.`);
  return parts.join(" ");
}
