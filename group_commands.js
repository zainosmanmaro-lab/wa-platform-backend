const GROUP_STATE = {
  welcome: new Set(),
  goodbye: new Set(),
  muted: new Map(),
  bannedWords: new Map(),
  warns: new Map(),
  humorCount: new Map(),
  xoGames: new Map(),
  confessions: new Map()
};

const ADVICE_LIST = [
  "متاخدش قرار وانت غضبان، وافصل ساعة قبل أي رد.",
  "الاستمرارية الصغيرة كل يوم تكسب أي مجهود ضخم متقطع.",
  "اختار صحبة بتشدك لقدام مش بتبررلك الوقوف."
];
const JOKES_LIST = [
  "مرة واحد بخيل اشترى تليفون شاشة لمس... بقى يلمس من بعيد عشان ميتآكلش.",
  "مدرس سأل طالب: يعني إيه مستحيل؟ قاله: إنك تلاقي قلم جاف شغال في البيت.",
  "واحد بيقول لصاحبه: أنا حاسس إن ذاكرتي بقت ضعيفة، قاله: من إمتى؟ قاله: من إمتى إيه؟"
];
const RELIGIOUS_LIST = [
  "صلِّ على النبي ﷺ — اللهم صلّ وسلم وبارك على سيدنا محمد.",
  "﴿ أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ ﴾",
  "الكلمة الطيبة صدقة، وجبر الخواطر عبادة."
];
const ROAST_TEMPLATES = [
  "اتقفش وهو بيحاول يفتح باب مكتوب عليه اسحب فزقّه بكل ثقة.",
  "نسخة تجريبية من البني آدم بتحتاج ريستارت كل ساعتين.",
  "أكتر واحد بيعمل نفسه مشغول وقت الشغل."
];
const TRUTH_OR_DARE = [
  "لو خيروك: تقفل النت شهر كامل ولا تقفل الموبايل أسبوع؟",
  "اعترف: آخر مرة كذبت فيها كانت ليه؟",
  "لو خيروك: تسافر لوحدك لأي بلد ولا تروح رحلة مع الجروب كله؟"
];

function normalizePhone(jid = "") {
  return String(jid).split("@")[0].split(":")[0].replace(/\D/g, "");
}
function getGroupSet(map, gid) {
  if (!map.has(gid)) map.set(gid, new Set());
  return map.get(gid);
}
function getGroupMap(map, gid) {
  if (!map.has(gid)) map.set(gid, new Map());
  return map.get(gid);
}
function pickRandom(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
function extractMentionOrQuoted(msg, text) {
  const ctx = msg.message?.extendedTextMessage?.contextInfo;
  if (ctx?.mentionedJid?.length) return ctx.mentionedJid[0];
  if (ctx?.participant) return ctx.participant;
  const m = text.match(/@(\d{5,15})/);
  return m ? m[1] + "@s.whatsapp.net" : null;
}
async function isGroupAdmin(sock, groupJid, userJid, ownerSet) {
  if (!groupJid.endsWith("@g.us")) return false;
  const num = normalizePhone(userJid);
  if (ownerSet && ownerSet.has(num)) return true;
  try {
    const meta = await sock.groupMetadata(groupJid);
    return (meta.participants || []).some(
      (pt) => normalizePhone(pt.id) === num && (pt.admin === "admin" || pt.admin === "superadmin")
    );
  } catch {
    return false;
  }
}


function levenshteinCmd(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

const GROUP_COMMAND_ALIASES = {
  "نصيحه": "انصحني",
  "نصيحة": "انصحني",
  "نصح": "انصحني",
  "منشن_الكل": "منشن",
  "تاغ": "منشن",
  "نكته": "نكتة",
  "ديني": "ديني",
  "ترحيب": "ترحيب"
};

function findBestGroupCommand(inputCmd, validCommands) {
  const clean = String(inputCmd || "").trim().toLowerCase();
  if (!clean || !Array.isArray(validCommands) || !validCommands.length) return null;
  if (GROUP_COMMAND_ALIASES[clean]) return { match: GROUP_COMMAND_ALIASES[clean], score: 1 };

  let best = null;
  let bestDist = Infinity;
  for (const cmd of validCommands) {
    const dist = levenshteinCmd(clean, String(cmd).toLowerCase());
    if (dist < bestDist) {
      bestDist = dist;
      best = cmd;
    }
  }
  const maxLen = Math.max(clean.length, String(best || "").length) || 1;
  const score = 1 - bestDist / maxLen;
  return score >= 0.45 ? { match: best, score } : null;
}


const KNOWN_GROUP_COMMANDS = ["mp3","انصحني","نكته","ديني","حظك","حب","بحبك","رشق","اعترافات","ستيكر","صوره","لعبه","ترحيب","وداع","منشن","عشوائي","شبهي","فضح","زوجني","طلاق","هزار","نايم","برا","عطف","كتم","انذار"];

function normalizeArabicCmd(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u0623\u0625\u0622]/g, "\u0627")
    .replace(/\u0649/g, "\u064a");
}

function resolveFuzzyCommand(inputCmd) {
  const raw = String(inputCmd || "").trim();
  if (!raw) return null;
  if (GROUP_COMMAND_ALIASES[raw]) {
    return { match: GROUP_COMMAND_ALIASES[raw], reason: "alias" };
  }
  const normInput = normalizeArabicCmd(raw);
  for (const [k, v] of Object.entries(GROUP_COMMAND_ALIASES)) {
    if (normalizeArabicCmd(k) === normInput) return { match: v, reason: "alias" };
  }
  for (const cmd of KNOWN_GROUP_COMMANDS) {
    if (normalizeArabicCmd(cmd) === normInput) return { match: cmd, reason: "norm" };
  }
  let best = null;
  let bestDist = Infinity;
  for (const cmd of KNOWN_GROUP_COMMANDS) {
    const dist = levenshteinCmd(normInput, normalizeArabicCmd(cmd));
    if (dist < bestDist) {
      bestDist = dist;
      best = cmd;
    }
  }
  if (!best) return null;
  const maxLen = Math.max(normInput.length, normalizeArabicCmd(best).length) || 1;
  const score = 1 - bestDist / maxLen;
  return score >= 0.45 ? { match: best, score, reason: "fuzzy" } : null;
}

function attachGroupPack(sock, ownerSet) {
  sock.ev.on("messages.upsert", async ({ messages }) => {
    const msg = messages && messages[0];
    if (!msg || !msg.message) return;
    const jid = msg.key.remoteJid;
    if (!jid) return;
    const isGroup = jid.endsWith("@g.us");
    const senderJid = msg.key.participant || jid;
    const text = (
      msg.message.conversation ||
      msg.message.extendedTextMessage?.text ||
      msg.message.imageMessage?.caption ||
      msg.message.videoMessage?.caption ||
      ""
    ).trim();

    if (isGroup && !msg.key.fromMe && text) {
      const hMap = getGroupMap(GROUP_STATE.humorCount, jid);
      hMap.set(senderJid, (hMap.get(senderJid) || 0) + 1);

      const mutedSet = GROUP_STATE.muted.get(jid);
      if (mutedSet && mutedSet.has(normalizePhone(senderJid))) {
        try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
        return;
      }
      const badWords = GROUP_STATE.bannedWords.get(jid);
      if (badWords && [...badWords].some((w) => text.toLowerCase().includes(w))) {
        try { await sock.sendMessage(jid, { delete: msg.key }); } catch {}
        return;
      }
    }

    if (!/^[.!]/.test(text)) return;
    const body = text.slice(1).trim();
    const first = (body.split(/\s+/)[0] || "").toLowerCase();
    const rest = body.slice(first.length).trim();
    const targetJid = extractMentionOrQuoted(msg, text);
    const ctx = msg.message?.extendedTextMessage?.contextInfo;
    const quotedText = ctx?.quotedMessage?.conversation || ctx?.quotedMessage?.extendedTextMessage?.text || "";
    const url = (rest.match(/https?:\/\/\S+/i) || quotedText.match(/https?:\/\/\S+/i) || [])[0];

    if (body.startsWith("تحميل تيك")) {
      if (!url) return await sock.sendMessage(jid, { text: "اعمل ريبلاي على رابط تيك توك واكتب .تحميل تيك" }, { quoted: msg });
      return await sock.sendMessage(jid, { text: "⏳ جاري تنزيل الفيديو...\n" + url }, { quoted: msg });
    }
    
    const __origFirst = first;
    const __fuzzy = (!KNOWN_GROUP_COMMANDS.includes(first) && typeof resolveFuzzyCommand === "function") ? resolveFuzzyCommand(first) : null;
    let __didFuzzyNotify = false;
    if (__fuzzy && __fuzzy.match && __fuzzy.match !== __origFirst) {
      first = __fuzzy.match;
      __didFuzzyNotify = true;
      await sock.sendMessage(jid, { text: "\u26a0\ufe0f \u0627\u0644\u0623\u0645\u0631 *" + __origFirst + "* \u063a\u0644\u0637.\n\u2705 \u0627\u0644\u0623\u0645\u0631 \u0627\u0644\u0635\u062d: *" + first + "*\n\u23f3 \u062c\u0627\u0631\u064a \u062a\u0646\u0641\u064a\u0630 \u0627\u0644\u0623\u0645\u0631..." }, { quoted: msg });
    }
    const fuzzySuggestedOnce = __didFuzzyNotify;

    if (first === "mp3") {
      if (!url) return await sock.sendMessage(jid, { text: "اعمل ريبلاي على رابط فيديو واكتب .mp3" }, { quoted: msg });
      return await sock.sendMessage(jid, { text: "🎵 جاري التحويل إلى MP3...\n" + url }, { quoted: msg });
    }
    if (first === "انصحني") return await sock.sendMessage(jid, { text: "💡 " + pickRandom(ADVICE_LIST) }, { quoted: msg });
    if (first === "نكته") return await sock.sendMessage(jid, { text: "😂 " + pickRandom(JOKES_LIST) }, { quoted: msg });
    if (first === "ديني") return await sock.sendMessage(jid, { text: "🕌 " + pickRandom(RELIGIOUS_LIST) }, { quoted: msg });
    if (first === "حظك") return await sock.sendMessage(jid, { text: "🍀 حظك النهاردة: " + Math.floor(Math.random() * 101) + "%" }, { quoted: msg });
    if (first === "حب" && targetJid) {
      return await sock.sendMessage(jid, { text: "❤️ نسبة الحب: " + Math.floor(Math.random() * 101) + "%", mentions: [senderJid, targetJid] }, { quoted: msg });
    }
    if (first === "بحبك" && targetJid) {
      return await sock.sendMessage(jid, { text: "💘 @" + normalizePhone(senderJid) + " بيقولك بحبك يا @" + normalizePhone(targetJid), mentions: [senderJid, targetJid] }, { quoted: msg });
    }
    if (first === "رشق") {
      const key = ctx?.stanzaId ? { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant } : msg.key;
      try { await sock.sendMessage(jid, { react: { text: "❤️", key } }); } catch {}
      return;
    }
    if (body.startsWith("لو خيروك")) return await sock.sendMessage(jid, { text: "🤔 " + pickRandom(TRUTH_OR_DARE) }, { quoted: msg });
    if (first === "اعترافات") return await sock.sendMessage(jid, { text: "🕶️ اعتراف: " + pickRandom(TRUTH_OR_DARE) }, { quoted: msg });
    if (first === "ستيكر") return await sock.sendMessage(jid, { text: "🖼️ اعمل ريبلاي على صورة/فيديو لتحويله لملصق." }, { quoted: msg });
    if (body.startsWith("ستيكر صوتي")) return await sock.sendMessage(jid, { text: "🎧 اعمل ريبلاي على فيديو لاستخراج الصوت." }, { quoted: msg });
    if (first === "صوره") {
      const isCat = rest.includes("قط");
      const api = isCat ? "https://api.thecatapi.com/v1/images/search" : "https://dog.ceo/api/breeds/image/random";
      try {
        const r = await fetch(api);
        const d = await r.json();
        const imgUrl = Array.isArray(d) ? d[0]?.url : d?.message;
        if (imgUrl) return await sock.sendMessage(jid, { image: { url: imgUrl }, caption: isCat ? "قطط 🐱" : "كلاب 🐶" }, { quoted: msg });
      } catch {}
      return await sock.sendMessage(jid, { text: "تعذر جلب الصورة الآن." }, { quoted: msg });
    }
    if (first === "لعبه" && rest.toLowerCase() === "xo") {
      const b = ["1","2","3","4","5","6","7","8","9"];
      GROUP_STATE.xoGames.set(jid, { board: b, turn: "X" });
      return await sock.sendMessage(jid, { text: "🎮 XO:\n" + b.slice(0,3).join(" | ") + "\n" + b.slice(3,6).join(" | ") + "\n" + b.slice(6,9).join(" | ") }, { quoted: msg });
    }

    if (!isGroup) return;
    const meta = await sock.groupMetadata(jid);
    const participants = (meta.participants || []).map((pt) => pt.id);

    if (first === "ترحيب") { getGroupSet(GROUP_STATE.welcome, jid).add(jid); return await sock.sendMessage(jid, { text: "✅ تم تفعيل الترحيب." }, { quoted: msg }); }
    if (first === "وداع") { getGroupSet(GROUP_STATE.goodbye, jid).add(jid); return await sock.sendMessage(jid, { text: "✅ تم تفعيل الوداع." }, { quoted: msg }); }
    if (first === "منشن") return await sock.sendMessage(jid, { text: "📣 " + participants.map((p) => "@" + normalizePhone(p)).join(" "), mentions: participants }, { quoted: msg });
    if (first === "عشوائي") { const pick = pickRandom(participants); return await sock.sendMessage(jid, { text: "🎯 @" + normalizePhone(pick), mentions: [pick] }, { quoted: msg }); }
    if (first === "شبهي") { const pick = pickRandom(participants.filter((p) => p !== senderJid)); return await sock.sendMessage(jid, { text: "🪞 @" + normalizePhone(pick), mentions: [pick] }, { quoted: msg }); }
    if (first === "فضح") { const pick = targetJid || pickRandom(participants); return await sock.sendMessage(jid, { text: "🚨 @" + normalizePhone(pick) + " " + pickRandom(ROAST_TEMPLATES), mentions: [pick] }, { quoted: msg }); }
    if (first === "زوجني" && participants.length >= 2) {
      const a = pickRandom(participants);
      const b = pickRandom(participants.filter((p) => p !== a));
      return await sock.sendMessage(jid, { text: "💍 مبروك عقد زواج بين @" + normalizePhone(a) + " و @" + normalizePhone(b), mentions: [a, b] }, { quoted: msg });
    }
    if (first === "طلاق") { const pick = targetJid || pickRandom(participants); return await sock.sendMessage(jid, { text: "💔 طلاق بين @" + normalizePhone(senderJid) + " و @" + normalizePhone(pick), mentions: [senderJid, pick] }, { quoted: msg }); }
    if (first === "هزار") {
      const top = [...getGroupMap(GROUP_STATE.humorCount, jid).entries()].sort((a, b) => b[1] - a[1])[0];
      if (!top) return;
      return await sock.sendMessage(jid, { text: "🤣 @" + normalizePhone(top[0]) + " (" + top[1] + ")", mentions: [top[0]] }, { quoted: msg });
    }
    if (first === "نايم") {
      const hMap = getGroupMap(GROUP_STATE.humorCount, jid);
      const least = participants.slice().sort((a, b) => (hMap.get(a) || 0) - (hMap.get(b) || 0))[0];
      return await sock.sendMessage(jid, { text: "😴 @" + normalizePhone(least), mentions: [least] }, { quoted: msg });
    }

    const adminOk = await isGroupAdmin(sock, jid, senderJid, ownerSet);
    if (!adminOk) return;
    if (first === "برا" && targetJid) { await sock.groupParticipantsUpdate(jid, [targetJid], "remove"); return await sock.sendMessage(jid, { text: "🚪 تم الطرد.", mentions: [targetJid] }, { quoted: msg }); }
    if (first === "عطف" && targetJid) { await sock.groupParticipantsUpdate(jid, [targetJid], "promote"); return await sock.sendMessage(jid, { text: "👑 بقى أدمن.", mentions: [targetJid] }, { quoted: msg }); }
    if (first === "كتم" && targetJid) { getGroupSet(GROUP_STATE.muted, jid).add(normalizePhone(targetJid)); return await sock.sendMessage(jid, { text: "🔇 تم الكتم.", mentions: [targetJid] }, { quoted: msg }); }
    if (body.startsWith("منع كلمه") && rest) { getGroupSet(GROUP_STATE.bannedWords, jid).add(rest.toLowerCase()); return await sock.sendMessage(jid, { text: "🚫 تم منع: " + rest }, { quoted: msg }); }
    if (first === "انذار" && targetJid) {
      const wMap = getGroupMap(GROUP_STATE.warns, jid);
      const c = (wMap.get(targetJid) || 0) + 1;
      wMap.set(targetJid, c);
      if (c >= 10) { wMap.set(targetJid, 0); await sock.groupParticipantsUpdate(jid, [targetJid], "remove"); return await sock.sendMessage(jid, { text: "⛔ 10 إنذارات وتم الطرد.", mentions: [targetJid] }, { quoted: msg }); }
      return await sock.sendMessage(jid, { text: "⚠️ إنذار " + c + "/10", mentions: [targetJid] }, { quoted: msg });
    }
  });

  sock.ev.on("group-participants.update", async (ev) => {
    try {
      const gid = ev.id;
      for (const pId of (ev.participants || [])) {
        const num = normalizePhone(pId);
        if (ev.action === "add" && GROUP_STATE.welcome.has(gid)) {
          await sock.sendMessage(gid, { text: "👋 أهلاً @" + num, mentions: [pId] });
        } else if (ev.action === "remove" && GROUP_STATE.goodbye.has(gid)) {
          await sock.sendMessage(gid, { text: "وداعاً @" + num + " (" + num + ")", mentions: [pId] });
        }
      }
    } catch {}
  });
}

module.exports = { attachGroupPack };
