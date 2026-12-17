import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-block-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: corsHeaders });

  const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";
  const suppliedSecret = req.headers.get("x-block-push-secret") ?? "";
  if (!webhookSecret || suppliedSecret !== webhookSecret) {
    console.warn("BLOCK push: webhook secret check failed", {
      secretConfigured: Boolean(webhookSecret),
      customHeaderPresent: Boolean(suppliedSecret),
    });
    return new Response("Unauthorized", { status: 401, headers: corsHeaders });
  }

  const supabaseUrl = (Deno.env.get("BLOCK_URL") ?? "").replace(/\/$/, "");
  const serviceKey = Deno.env.get("BLOCK_SERVICE_ROLE_KEY") ?? "";
  const vapidPublic = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
  const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  const vapidSubject = Deno.env.get("VAPID_SUBJECT") ?? "mailto:block@blocklaunch.com";
  const missing = [
    !supabaseUrl && "BLOCK_URL",
    !serviceKey && "BLOCK_SERVICE_ROLE_KEY",
    !vapidPublic && "VAPID_PUBLIC_KEY",
    !vapidPrivate && "VAPID_PRIVATE_KEY",
  ].filter(Boolean);
  if (missing.length) return jsonResponse({ error: "Push secrets are incomplete", missing }, 500);

  let payload: any;
  try { payload = await req.json(); }
  catch { return new Response("Invalid JSON", { status: 400, headers: corsHeaders }); }

  const table = payload?.table ?? payload?.data?.table ?? "";
  const record = payload?.record ?? payload?.data?.record ?? payload;
  const receiverId = record?.receiver_id;
  const senderId = record?.sender_id;
  if (!receiverId || !senderId || receiverId === senderId) {
    return jsonResponse({ ok: true, skipped: true, reason: "No eligible recipient" });
  }

  const isCall = table === "call_push_events";
  const apiHeaders = { apikey: serviceKey, authorization: `Bearer ${serviceKey}` };
  const query = new URLSearchParams({ select: "endpoint,p256dh,auth", user_id: `eq.${receiverId}` });
  const response = await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?${query}`, { headers: apiHeaders });
  if (!response.ok) {
    const details = (await response.text()).slice(0, 1200);
    console.error("BLOCK push: subscriptions query rejected", response.status, details);
    return jsonResponse({ error: "Could not load subscriptions", status: response.status, details }, 502);
  }

  const subscriptions = await response.json();
  if (!Array.isArray(subscriptions)) return jsonResponse({ error: "Invalid subscriptions response" }, 502);
  webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

  const content = String(record.content ?? "").trim();
  const title = isCall ? "Входящий звонок · BLOCK" : "BLOCK";
  const body = isCall
    ? `${String(record.caller_name || "Пользователь BLOCK").slice(0, 70)} звонит тебе`
    : content
      ? (content.length > 140 ? content.slice(0, 137) + "..." : content)
      : (record.attachment_name?.startsWith("voice-message|")
        ? "🎙 Голосовое сообщение"
        : record.attachment_name ? "📎 " + record.attachment_name : "У тебя новое сообщение");

  const results = await Promise.all(subscriptions.map(async (sub: any) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({
          title,
          body,
          tag: isCall ? `block-call-${record.call_id || senderId}` : `block-message-${record.id || `${senderId}-${Date.now()}`}`,
          url: "./",
          requireInteraction: isCall,
        }),
      );
      return "sent";
    } catch (error) {
      const status = (error as any)?.statusCode;
      console.error("BLOCK push: provider rejected notification", {
        status: status ?? null,
        message: String((error as any)?.message ?? error).slice(0, 500),
      });
      if (status === 404 || status === 410) {
        const del = new URLSearchParams({ user_id: `eq.${receiverId}`, endpoint: `eq.${sub.endpoint}` });
        try {
          await fetch(`${supabaseUrl}/rest/v1/push_subscriptions?${del}`, {
            method: "DELETE",
            headers: { ...apiHeaders, Prefer: "return=minimal" },
          });
        } catch (cleanupError) {
          console.warn("BLOCK push: expired subscription cleanup failed", String(cleanupError));
        }
      }
      return "failed";
    }
  }));

  const sent = results.filter(x => x === "sent").length;
  const failed = results.filter(x => x === "failed").length;
  console.info("BLOCK push: delivery complete", { table, subscriptions: subscriptions.length, sent, failed });
  return jsonResponse({ ok: true, type: isCall ? "call" : "message", subscriptions: subscriptions.length, sent, failed });
});