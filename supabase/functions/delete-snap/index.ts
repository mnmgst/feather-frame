// Delete one of your own snaps: the row and its photo in Storage.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth } = token ? await supabase.auth.getUser(token) : { data: { user: null } };
    if (!auth?.user) return json({ error: "Please log in." }, 401);

    const id = String(body.id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "Bad snap id" }, 400);
    const { data: snap } = await supabase.from("snaps").select("id,user_id,image_path").eq("id", id).maybeSingle();
    if (!snap) return json({ error: "Snap not found" }, 404);
    if (snap.user_id !== auth.user.id) return json({ error: "You can only delete your own snaps." }, 403);

    const { error: delErr } = await supabase.from("snaps").delete().eq("id", id);
    if (delErr) throw new Error(delErr.message);
    await supabase.storage.from("snaps").remove([snap.image_path]);
    return json({ deleted: id });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
