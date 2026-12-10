import { createClient } from "npm:@supabase/supabase-js@2.57.0";
import webpush from "npm:web-push@3.6.7";
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const out = (x:unknown,s=200) => new Response(JSON.stringify(x),{status:s,headers:{...cors,"Content-Type":"application/json"}});
const url = Deno.env.get("BLOCK_URL") ?? "";
const service = Deno.env.get("BLOCK_SERVICE_ROLE_KEY") ?? "";
const admin = createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
function allowed(tz:string) {
  try {
    const h = Number(new Intl.DateTimeFormat("en-GB",{timeZone:tz,hour:"2-digit",hourCycle:"h23"}).format(new Date()));
    return h < 8 || h >= 13;
  } catch { return false; }
}
async function vapidConfig() {
  const {data,error} = await admin.rpc("blovito_get_vapid_config");
  if(error) throw error;
  return {pub:Deno.env.get("VAPID_PUBLIC_KEY")??data?.blovito_vapid_public_key??"",priv:Deno.env.get("VAPID_PRIVATE_KEY")??data?.blovito_vapid_private_key??"",subject:Deno.env.get("VAPID_SUBJECT")??data?.blovito_vapid_subject??"mailto:notifications@blovito.app"};
}
async function sendPush(userId:string,payload:unknown) {
  const {data:subs,error} = await admin.from("blovito_push_subscriptions").select("endpoint,p256dh,auth").eq("user_id",userId);
  if(error) throw error;
  const vapid = await vapidConfig();
  if(!vapid.pub || !vapid.priv || !subs?.length) return 0;
  webpush.setVapidDetails(vapid.subject,vapid.pub,vapid.priv);
  let sent=0;
  for(const s of subs) {
    try { await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth}},JSON.stringify(payload)); sent++; }
    catch(e) { const status=(e as any)?.statusCode; if(status===404||status===410) await admin.from("blovito_push_subscriptions").delete().eq("endpoint",s.endpoint); }
  }
  return sent;
}
function hasContactDetails(s:string) {
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(s) ||
    /(?:\+?\d[\d\s().-]{7,}\d)/.test(s) ||
    /(?:https?:\/\/|www\.)/i.test(s);
}
Deno.serve(async req => {
  if(req.method==="OPTIONS") return new Response("ok",{headers:cors});
  if(req.method!=="POST") return out({error:"Method not allowed"},405);
  try {
    const token=(req.headers.get("Authorization")??"").replace(/^Bearer\s+/i,"");
    if(!token) return out({error:"Unauthorized"},401);
    const {data:auth,error:authError}=await admin.auth.getUser(token);
    if(authError||!auth.user) return out({error:"Unauthorized"},401);
    const uid=auth.user.id;
    const body=await req.json();
    if(body?.action==="open") {
      const {data:listing,error}=await admin.from("blovito_listings").select("id,seller_id,title,status").eq("id",body.listing_id).single();
      if(error||!listing||listing.status!=="active") return out({error:"Объявление недоступно"},404);
      if(listing.seller_id===uid) return out({error:"Нельзя написать самому себе"},400);
      const {data:conversation,error:convError}=await admin.from("blovito_conversations").upsert({listing_id:listing.id,buyer_id:uid,seller_id:listing.seller_id},{onConflict:"listing_id,buyer_id"}).select("id,listing_id,buyer_id,seller_id,updated_at").single();
      if(convError) throw convError;
      return out({ok:true,conversation,listing_title:listing.title});
    }
    if(body?.action==="read") {
      const id=body.conversation_id;
      const {data:conversation,error}=await admin.from("blovito_conversations").select("id,buyer_id,seller_id").eq("id",id).single();
      if(error||!conversation||(conversation.buyer_id!==uid&&conversation.seller_id!==uid)) return out({error:"Чат не найден"},404);
      const {error:updateError}=await admin.from("blovito_messages").update({read_at:new Date().toISOString()}).eq("conversation_id",id).neq("sender_id",uid).is("read_at",null);
      if(updateError) throw updateError;
      return out({ok:true});
    }
    if(body?.action==="send") {
      const id=body.conversation_id;
      const message=typeof body.message==="string"?body.message.trim():"";
      if(!message||message.length>1000) return out({error:"Сообщение должно содержать от 1 до 1000 символов"},400);
      if(hasContactDetails(message)) return out({error:"Не отправляй телефон, email или ссылки. Общайся внутри BloVito и не делись личными данными."},400);
      const {data:conversation,error:convError}=await admin.from("blovito_conversations").select("id,buyer_id,seller_id,listing_id,listing:blovito_listings(title)").eq("id",id).single();
      if(convError||!conversation||(conversation.buyer_id!==uid&&conversation.seller_id!==uid)) return out({error:"Чат не найден"},404);
      const recipientId=conversation.buyer_id===uid?conversation.seller_id:conversation.buyer_id;
      const {data:sender}=await admin.from("blovito_profiles").select("username").eq("id",uid).single();
      const {data:recipient}=await admin.from("blovito_profiles").select("timezone").eq("id",recipientId).single();
      const {data:saved,error:saveError}=await admin.from("blovito_messages").insert({conversation_id:id,sender_id:uid,body:message}).select("*").single();
      if(saveError) throw saveError;
      await admin.from("blovito_conversations").update({updated_at:new Date().toISOString()}).eq("id",id);
      await admin.from("blovito_notifications").insert({user_id:recipientId,title:"Новое сообщение · BloVito",body:"@"+(sender?.username||"Участник")+" написал(а) по объявлению «"+(conversation.listing?.title||"товар")+"».",url:"./"});
      let pushQueued=true;
      if(allowed(recipient?.timezone||"Europe/Moscow")) {
        const sent=await sendPush(recipientId,{title:"Новое сообщение · BloVito",body:"@"+(sender?.username||"Участник")+": "+message.slice(0,120),tag:"blovito-chat-"+id,url:"./"});
        if(sent>0) {
          await admin.from("blovito_messages").update({push_sent_at:new Date().toISOString()}).eq("id",saved.id);
          pushQueued=false;
        }
      }
      return out({ok:true,message:saved,push_queued:pushQueued});
    }
    return out({error:"Unknown action"},400);
  } catch(e) {
    console.error("BloVito chat",e);
    return out({error:"Не удалось выполнить действие. Попробуй ещё раз."},500);
  }
});