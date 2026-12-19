
const fs = require("fs");
const p = process.env.HOME + "/wa-platform-backend/server.js";
let code = fs.readFileSync(p, "utf8");
if (!code.includes("messages.upsert")) {
  const hook = `
sock.ev.on("messages.upsert", async ({ messages, type }) => {
  if (type !== "notify") return;
  const msg = messages[0];
  if (!msg?.message || msg.key.fromMe) return;
  const from = msg.key.remoteJid;
  const text = (msg.message.conversation || msg.message.extendedTextMessage?.text || "").trim();
  if (text === ".اوامر" || text === ".أوامر") {
    await sock.sendMessage(from, { text: "قائمة الأوامر:\n.اوامر\n.حالة\n.وقت\n.ايدي" });
  } else if (text === ".حالة") {
    await sock.sendMessage(from, { text: "البوت شغال تمام" });
  } else if (text === ".وقت") {
    await sock.sendMessage(from, { text: new Date().toLocaleString("ar-EG") });
  } else if (text === ".ايدي") {
    await sock.sendMessage(from, { text: "JID: " + from });
  }
});
`;
  if (code.includes("sock.ev.on('connection.update'")) {
    code = code.replace("sock.ev.on('connection.update'", hook + "\nsock.ev.on('connection.update'");
  } else if (code.includes("sock.ev.on(\"connection.update\"")) {
    code = code.replace("sock.ev.on(\"connection.update\"", hook + "\nsock.ev.on(\"connection.update\"");
  } else {
    code += "\n" + hook;
  }
  fs.writeFileSync(p, code, "utf8");
  console.log("ADDED_OK");
} else {
  console.log("ALREADY_EXISTS");
}
