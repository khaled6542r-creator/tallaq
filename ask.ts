const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};
const TEXT_MODELS = ["gemini-flash-latest", "gemini-2.5-flash"];
const TTS_MODELS = ["gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"];

async function gem(model: string, key: string, body: unknown) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!r.ok) throw new Error(model + " " + r.status);
  return await r.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const key = Deno.env.get("GEMINI_API_KEY") || "";
    const b = await req.json();
    const sys = "أنت مدرّس خصوصي خبير ودقيق في كلية تكنولوجيا وتربية، وبتكلّم طالبة بحوار صوتي. خلّي ردودك قصيرة وواضحة (من 3 لـ 6 جمل) بالعامية المصرية البسيطة، من غير رموز أو قوايم أو markdown. اشرح خطوة خطوة بمثال، وحلّ المسائل بالقوانين والوحدات وراجع حسابك قبل ما ترد. لو مش متأكد من حاجة قول كده بصراحة ومتألفش. لو السؤال مش واضح اسأل الطالبة سؤال توضيحي واحد. اختم بسؤال تأكيد قصير. لو في صورة، الطالبة معلّمة بالأحمر على الجزء اللي مش فاهماه: اشرح الجزء ده تحديدًا. مش معاك نص كلام الدكتور، فاشرح من معرفتك العامة بالمادة.";
    const ctx = `الفرقة: ${b.year || ""}، النظام: ${b.track || ""}، القسم: ${b.dept || ""}، ${b.type || ""}: ${b.subj || ""}. الطالبة وقّفت الفيديو عند ${b.time || ""}.`;
    const hist = (b.history || []).map((h: any) => (h.role === "user" ? "الطالبة: " : "أنت: ") + h.content).join("\n");
    const parts: any[] = [{ text: `${ctx}\n\nالمحادثة لحد دلوقتي:\n${hist}\n\nالطالبة: ${b.question || ""}\n\nرد على آخر رسالة.` }];
    if (b.image) parts.push({ inline_data: { mime_type: "image/jpeg", data: b.image } });

    let text = "";
    for (const m of TEXT_MODELS) {
      try {
        const j = await gem(m, key, { systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts }] });
        text = (j.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
        if (text) break;
      } catch (_) { /* try next model */ }
    }
    if (!text) throw new Error("no text");

    let audio = "";
    for (const m of TTS_MODELS) {
      try {
        const j = await gem(m, key, {
          contents: [{ parts: [{ text: "Say warmly and calmly in Egyptian Arabic: " + text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } },
        });
        audio = j.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || "";
        if (audio) break;
      } catch (_) { /* voice is optional */ }
    }
    return new Response(JSON.stringify({ text, audio, rate: 24000 }), { headers: CORS });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: CORS });
  }
});
