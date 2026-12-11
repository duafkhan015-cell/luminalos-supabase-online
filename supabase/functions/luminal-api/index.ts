import {createClient} from "https://esm.sh/@supabase/supabase-js@2.120.0";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:cors});
const fail=(message:string,status=400)=>json({error:message},status);
const env=(key:string)=>Deno.env.get(key)||"";
const clean=(v:unknown,n=80)=>String(v??"").trim().slice(0,n);
const hash=async(value:string)=>{const bytes=new TextEncoder().encode(value);const digest=await crypto.subtle.digest("SHA-256",bytes);return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");};
const codeHash=async(code:string)=>{const pepper=env("CODE_PEPPER");if(!pepper)throw new Error("CODE_PEPPER is not configured.");return hash(pepper+":"+code.trim().toUpperCase());};
const constantTimeEqual=(a:string,b:string)=>{const x=new TextEncoder().encode(a),y=new TextEncoder().encode(b);let diff=x.length^y.length;for(let i=0;i<Math.max(x.length,y.length);i++)diff|=(x[i%x.length]||0)^(y[i%y.length]||0);return diff===0&&x.length>0;};
const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const makeCode=()=>{const bytes=crypto.getRandomValues(new Uint8Array(10));const s=Array.from(bytes,b=>alphabet[b%alphabet.length]).join("");return `LUMI-${s.slice(0,5)}-${s.slice(5)}`;};

Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
  if(req.method!=="POST")return fail("Use POST.",405);
  try{
    const url=env("SUPABASE_URL"),anon=env("SUPABASE_ANON_KEY"),serviceKey=env("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!anon||!serviceKey)return fail("Backend is not configured.",503);
    const bearer=req.headers.get("Authorization")||"";
    const userClient=createClient(url,anon,{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error:userError}=await userClient.auth.getUser();
    if(userError||!user)return fail("Sign in is required.",401);
    const db=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
    const body=await req.json(),action=clean(body.action,40),data=body.data||{},uid=user.id;
    if(action==="bootstrap"){
      const {data:profile,error}=await db.from("profiles").upsert({user_id:uid,last_seen_at:new Date().toISOString()},{onConflict:"user_id"}).select("access_granted,banned").single();
      if(error)throw error;
      await db.rpc("luminal_increment_stat",{stat_name:"visits",amount:1});
      return json({uid,banned:profile.banned,accessGranted:profile.access_granted});
    }
    if(action==="redeemAccessCode"){
      if(!env("CODE_PEPPER"))return fail("Access service is not configured.",503);
      const code=clean(data.code,80).toUpperCase();if(code.length<8)return fail("Enter a valid code.");
      const ip=req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"unknown",key="redeem_"+await hash(ip);
      const {data:rate}=await db.from("auth_rate_limits").select("attempts,lock_until").eq("key",key).maybeSingle();
      if(rate?.lock_until&&new Date(rate.lock_until)>new Date())return fail("Too many tries. Wait a few minutes.",429);
      const {data:result,error}=await db.rpc("luminal_redeem_code",{p_hash:await codeHash(code),p_user:uid});if(error)throw error;
      if(result==="banned")return fail("This visitor is blocked.",403);
      if(result==="invalid"){
        const attempts=(rate?.attempts||0)+1,lockUntil=attempts>=8?new Date(Date.now()+10*60*1000).toISOString():null;
        await db.from("auth_rate_limits").upsert({key,attempts,lock_until:lockUntil,updated_at:new Date().toISOString()});
        return fail("Invalid or already-used code.",404);
      }
      await db.from("auth_rate_limits").upsert({key,attempts:0,lock_until:null,updated_at:new Date().toISOString()});
      await db.from("site_events").insert({action:"Access code redeemed",user_id:uid});
      return json({ok:true});
    }
    if(action==="adminLogin"){
      const ip=req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()||"unknown",key="admin_"+await hash(ip);
      const {data:rate}=await db.from("auth_rate_limits").select("attempts,lock_until").eq("key",key).maybeSingle();
      if(rate?.lock_until&&new Date(rate.lock_until)>new Date())return fail("Too many tries. Wait a few minutes.",429);
      const supplied=clean(data.code,120),expected=env("ADMIN_ACCESS_CODE");if(!expected)return fail("Admin service is not configured.",503);
      if(!constantTimeEqual(supplied,expected)){const attempts=(rate?.attempts||0)+1,lockUntil=attempts>=5?new Date(Date.now()+15*60*1000).toISOString():null;await db.from("auth_rate_limits").upsert({key,attempts,lock_until:lockUntil,updated_at:new Date().toISOString()});return fail("Incorrect administrator code.",403);}
      await db.from("auth_rate_limits").upsert({key,attempts:0,lock_until:null,updated_at:new Date().toISOString()});
      const {data:existingAdmin}=await db.from("admin_users").select("role").eq("user_id",uid).maybeSingle();let role=existingAdmin?.role||"";if(!existingAdmin){const {count}=await db.from("admin_users").select("user_id",{count:"exact",head:true}).eq("role","owner");role=(count||0)===0?"owner":"moderator";const {error}=await db.from("admin_users").insert({user_id:uid,role});if(error)throw error;}await db.from("site_events").insert({action:"Administrator signed in",user_id:uid});return json({ok:true,role});
    }
    if(action==="checkStatus"){
      const {data:profile,error}=await db.from("profiles").select("access_granted,banned").eq("user_id",uid).maybeSingle();if(error)throw error;
      return json({banned:!!profile?.banned,accessGranted:!!profile?.access_granted});
    }
    const {data:isAdmin}=await db.from("admin_users").select("user_id,role").eq("user_id",uid).maybeSingle();
    if(!isAdmin)return fail("Administrator access is required.",403);
    const role=isAdmin.role||"moderator";
    if(action==="createAccessCode"){
      if(!["owner","admin"].includes(role))return fail("Your administrator role cannot create access codes.",403);
      if(!env("CODE_PEPPER"))return fail("Access service is not configured.",503);
      const maxUses=Math.max(1,Math.min(500,Number(data.maxUses)||1)),days=Number(data.expiresInDays)||0;if(days<0||days>3650)return fail("Expiration must be between 1 and 3650 days, or 0 for never.");
      const expiresAt=days?new Date(Date.now()+days*86400000).toISOString():null;
      const code=makeCode(),label=clean(data.label,40),digest=await codeHash(code);
      const {error}=await db.from("access_codes").insert({code_hash:digest,suffix:code.slice(-4),label,created_by:uid,max_uses:maxUses,expires_at:expiresAt});if(error)throw error;
      await db.rpc("luminal_increment_stat",{stat_name:"codes_created",amount:1});await db.from("site_events").insert({action:"Access code created",user_id:uid});return json({code,id:digest});
    }
    if(action==="revokeAccessCode"){
      if(!["owner","admin"].includes(role))return fail("Your administrator role cannot revoke codes.",403);
      const id=clean(data.id,64);if(!/^[a-f0-9]{64}$/.test(id))return fail("Choose a valid access code.");
      const {data:row,error}=await db.from("access_codes").select("use_count,max_uses,revoked_at").eq("code_hash",id).maybeSingle();if(error)throw error;if(!row)return fail("Code not found.",404);
      if(row.use_count<row.max_uses&&!row.revoked_at){await db.from("access_codes").update({revoked_at:new Date().toISOString()}).eq("code_hash",id);await db.from("site_events").insert({action:"Access code revoked",user_id:uid});}
      return json({ok:true});
    }
    if(action==="setAdminRole"){
      if(role!=="owner")return fail("Only the owner can manage administrator roles.",403);
      const target=clean(data.uid,64),newRole=clean(data.role,16);if(!/^[0-9a-f-]{36}$/i.test(target)||target===uid)return fail("Choose another valid administrator.");
      if(!["owner","admin","moderator","none"].includes(newRole))return fail("Choose owner, admin, moderator, or none.");
      const {data:targetProfile}=await db.from("profiles").select("user_id").eq("user_id",target).maybeSingle();if(!targetProfile)return fail("Visitor not found.",404);
      const {data:targetAdmin}=await db.from("admin_users").select("role").eq("user_id",target).maybeSingle();
      if(targetAdmin?.role==="owner"&&newRole!=="owner"){const {count}=await db.from("admin_users").select("user_id",{count:"exact",head:true}).eq("role","owner");if((count||0)<=1)return fail("Promote another owner before removing the last owner.");}
      if(newRole==="none"){await db.from("admin_users").delete().eq("user_id",target);}else{const {error}=await db.from("admin_users").upsert({user_id:target,role:newRole},{onConflict:"user_id"});if(error)throw error;}
      await db.from("site_events").insert({action:"Administrator role changed to "+newRole,user_id:uid});return json({ok:true});
    }
    if(action==="setUserBan"){
      const target=clean(data.uid,64),banned=data.banned===true;if(!target||target===uid)return fail("Choose a different visitor.");
      const {data:targetProfile,error}=await db.from("profiles").select("user_id,banned").eq("user_id",target).maybeSingle();if(error)throw error;if(!targetProfile)return fail("Visitor not found.",404);
      const {data:targetAdmin}=await db.from("admin_users").select("user_id").eq("user_id",target).maybeSingle();if(targetAdmin)return fail("Administrator accounts cannot be banned here.",409);
      if(!!targetProfile.banned!==banned){const {error:updateError}=await db.from("profiles").update({banned,last_seen_at:new Date().toISOString()}).eq("user_id",target);if(updateError)throw updateError;await db.rpc("luminal_increment_stat",{stat_name:"bans",amount:banned?1:-1});await db.from("site_events").insert({action:banned?"Visitor banned":"Visitor unbanned",user_id:uid});}
      return json({ok:true});
    }
    if(action==="getAdminData"){
      const [{data:stats},{data:users},{data:codes},{data:events},{data:admins}]=await Promise.all([
        db.from("site_stats").select("visits,unlocks,codes_created,bans").eq("id",1).single(),
        db.from("profiles").select("user_id,banned,access_granted,last_seen_at").order("last_seen_at",{ascending:false}).limit(60),
        db.from("access_codes").select("code_hash,suffix,label,used_at,revoked_at,created_at,use_count,max_uses,expires_at").order("created_at",{ascending:false}).limit(100),
        db.from("site_events").select("action,created_at,user_id").order("created_at",{ascending:false}).limit(100),
        db.from("admin_users").select("user_id,role").order("created_at",{ascending:true})
      ]);
      return json({currentRole:role,stats:{visits:stats?.visits||0,unlocks:stats?.unlocks||0,codesCreated:stats?.codes_created||0,bans:stats?.bans||0},users:(users||[]).map(x=>({uid:x.user_id,banned:x.banned,accessGranted:x.access_granted,lastSeen:x.last_seen_at})),codes:(codes||[]).map(x=>({id:x.code_hash,suffix:x.suffix,label:x.label,used:x.use_count>=x.max_uses,uses:x.use_count||0,maxUses:x.max_uses||1,expiresAt:x.expires_at,revoked:!!x.revoked_at,createdAt:x.created_at})),events:(events||[]).map(x=>({action:x.action,when:x.created_at,uid:x.user_id})),admins:(admins||[]).map(x=>({uid:x.user_id,role:x.role||"moderator"}))});
    }
    return fail("Unknown action.",404);
  }catch(e){console.error(e);return fail("The online service could not complete that request.",500);}
});

