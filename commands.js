async function handleCommand(sock, sessionId, msg) {
  if (!msg || !msg.message || !msg.key || msg.key.fromMe) return;
  const from = msg.key.remoteJid;
  const text = (
    msg.message.conversation ||
    (msg.message.extendedTextMessage && msg.message.extendedTextMessage.text) ||
    ""
  ).trim();

  if (text === ".اوامر" || text === ".أوامر") {
    await sock.sendMessage(from, {
      text: "قائمة الأوامر (" + sessionId + "):\n• .اوامر — عرض القائمة\n• .حالة — فحص الاتصال\n• .وقت — الوقت الحالي\n• .ايدي — معرف الشات"
    });
  } else if (text === ".حالة") {
    await sock.sendMessage(from, { text: "البوت شغال تمام ✅" });
  } else if (text === ".وقت") {
    await sock.sendMessage(from, { text: new Date().toLocaleString("ar-EG") });
  } else if (text === ".ايدي") {
    await sock.sendMessage(from, { text: "JID: " + from });
  }
}

module.exports = { handleCommand };
