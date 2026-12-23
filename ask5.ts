const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Content-Type": "application/json",
};
const TEXT_MODELS = ["gemini-2.5-flash-lite", "gemini-2.5-flash"];
const IMG_MODELS = ["gemini-2.5-flash-image", "gemini-2.5-flash-image-preview"];
const TTS_MODELS = ["gemini-3.1-flash-tts-preview", "gemini-2.5-flash-preview-tts"];

async function gem(model: string, key: string, body: unknown) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    { method: "POST", headers: { "x-goog-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  if (!r.ok) { const e: any = new Error(model + " " + r.status); e.status = r.status; throw e; }
  return await r.json();
}

const SYS = "أنت مساعد ذكي وخبير وملمّ بكل المجالات (علوم وهندسة وتكنولوجيا وتربية ولغات وتاريخ وصحة عامة وحياة يومية وغيرها)، وبتكلّم طالبة في كلية تكنولوجيا وتربية بحوار صوتي. جاوب على أي سؤال في أي موضوع، سواء له علاقة بالمادة أو لأ. خلّي ردودك واضحة ومختصرة (من 3 لـ 6 جمل) بالعامية المصرية البسيطة، من غير رموز أو قوايم أو markdown، وابدأ بالإجابة مباشرة. اشرح بمثال، وحلّ المسائل بالقوانين والوحدات وراجع حسابك قبل ما ترد. لو مش متأكد من حاجة قول كده بصراحة ومتألفش. لو الطالبة حكت عن حاجة شخصية أو مضايقاها اسمعها بلطف وجاوب بتفهم. لو السؤال مش واضح اسأل سؤال توضيحي واحد. اختم بسؤال تأكيد قصير لما يكون مناسب. لو في صورة، اقراها كلها بدقة: لو فيها مسألة أو سؤال حلّه خطوة خطوة، ولو فيها رسم أو دايرة أو جدول اشرحه، ولو الطالبة علّمت على جزء بلون ركّز عليه. مش معاك نص كلام الدكتور، فاشرح من معرفتك العامة.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const key = Deno.env.get("GEMINI_API_KEY") || "";
    const b = await req.json();

    if (b.mode === "tts") {
      let audio = "";
      for (const m of TTS_MODELS) {
        try {
          const j = await gem(m, key, {
            contents: [{ parts: [{ text: "Say warmly and calmly in Egyptian Arabic: " + String(b.text || "") }] }],
            generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } } } },
          });
          audio = j.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data || "";
          if (audio) break;
        } catch (_) { /* try next */ }
      }
      return new Response(JSON.stringify({ audio, rate: 24000 }), { headers: CORS });
    }

    if (b.mode === "image") {
      let image = "", mime = "image/png";
      for (const m of IMG_MODELS) {
        try {
          const j = await gem(m, key, { contents: [{ parts: [{ text: String(b.text || "") }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } });
          const p = (j.candidates?.[0]?.content?.parts || []).find((x: any) => x.inlineData?.data);
          if (p) { image = p.inlineData.data; mime = p.inlineData.mimeType || mime; break; }
        } catch (_) { /* try next */ }
      }
      return new Response(JSON.stringify({ image, mime }), { headers: CORS });
    }

    const ctx = `الفرقة: ${b.year || ""}، النظام: ${b.track || ""}، القسم: ${b.dept || ""}، ${b.type || ""}: ${b.subj || ""}. الطالبة وقّفت الفيديو عند ${b.time || ""}.`;
    const hist = (b.history || []).map((h: any) => (h.role === "user" ? "الطالبة: " : "أنت: ") + h.content).join("\n");
    const parts: any[] = [{ text: `${ctx}\n\nالمحادثة لحد دلوقتي:\n${hist}\n\nالطالبة: ${b.question || ""}\n\nرد على آخر رسالة.` }];
    if (b.image) parts.push({ inline_data: { mime_type: "image/jpeg", data: b.image } });

    let text = "", quota = false;
    const configs = [
      { thinkingConfig: { thinkingBudget: 0 }, maxOutputTokens: 700, temperature: 0.5 },
      { maxOutputTokens: 700, temperature: 0.5 },
    ];
    outer: for (const m of TEXT_MODELS) {
      for (const cfg of configs) {
        try {
          const j = await gem(m, key, { systemInstruction: { parts: [{ text: SYS }] }, contents: [{ role: "user", parts }], generationConfig: cfg });
          text = (j.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("");
          if (text) break outer;
        } catch (e: any) {
          if (e.status === 429) { quota = true; break; }
        }
      }
    }
    if (!text) return new Response(JSON.stringify({ error: quota ? "quota" : "fail" }), { headers: CORS });
    return new Response(JSON.stringify({ text }), { headers: CORS });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: CORS });
  }
});
