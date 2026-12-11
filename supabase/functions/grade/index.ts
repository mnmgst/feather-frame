// Feather Frame grader: stores the photo, asks Claude to judge it against the rubric,
// computes the score deterministically, and saves the snap.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const BEHAVIORS = [
  "back_turned", "perched", "facing_camera",
  "flight", "singing", "feeding", "bathing", "nesting", "display", "other_action",
];

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "is_bird", "species_common", "species_scientific", "id_confidence", "bird_count",
    "cameo_animals", "cameo_interaction", "framing", "clarity", "behavior", "pose",
    "golden_hour", "natural_habitat", "photo_location", "rarity", "captive", "screen_photo", "fake", "critique",
  ],
  properties: {
    is_bird: { type: "boolean", description: "A real bird is the main subject" },
    species_common: { type: "string", description: "Standard common species name only (e.g. 'Western Gull'), never age, sex or plumage notes like 'juvenile' or 'female'. Empty if no bird." },
    species_scientific: { type: "string" },
    id_confidence: { type: "string", enum: ["low", "medium", "high"] },
    bird_count: { type: "integer", description: "How many birds of the main species are in frame" },
    cameo_animals: {
      type: "array", items: { type: "string" },
      description: "Other animals in frame (other bird species, mammals, reptiles, insects if prominent). Distinct kinds only.",
    },
    cameo_interaction: { type: "boolean", description: "Main bird is clearly interacting with a cameo animal" },
    framing: { type: "integer", description: "0-25" },
    clarity: { type: "integer", description: "0-20" },
    behavior: { type: "string", enum: BEHAVIORS },
    pose: { type: "integer", description: "0-25" },
    golden_hour: { type: "boolean" },
    natural_habitat: { type: "boolean", description: "Natural perch/setting, not a feeder, wire, or building" },
    photo_location: { type: "string", description: "Best guess of where the photo was taken, e.g. 'Vancouver, BC' or 'Tower of London'. Empty if there are no clues." },
    rarity: { type: "string", enum: ["common", "uncommon", "rare", "vagrant"], description: "Rarity at photo_location (or the player's region if unknown) in the month the photo was taken" },
    captive: { type: "boolean", description: "Zoo, pet, cage, farm or other domestic bird" },
    screen_photo: { type: "boolean", description: "Photo of a screen or printed photo, not a live scene" },
    fake: { type: "boolean", description: "Drawing, toy, AI-generated, or stock image with watermark" },
    critique: { type: "string", description: "One or two sentences in Professor Wren's voice" },
  },
};

const SYSTEM = `You are Professor Wren, the eccentric, warm, slightly theatrical judge of Feather Frame, a bird photography game.
Look at the photo and fill in every field honestly. Be a fair but demanding judge: most casual phone photos should land in the middle of each range.

Rubric for the subjective scores:
- framing (0-25): bird fills a good share of the frame (not a speck, not cropped), head and eye fully in frame, pleasing placement (centered or rule of thirds). A tiny distant bird scores under 8.
- clarity (0-20): sharp focus on the eye, good exposure, no unintended blur.
- pose (0-25): back turned or hidden 0-6; perched with eye visible 7-14; facing the camera with a catchlight 15-18; caught in action (flight, singing, feeding, bathing, nesting, display) 19-25.

Rarity is relative to where the photo was taken and the month it was taken. If approximate coordinates are given, trust them over visual clues. Use landscape, architecture, signage, habitat, and the species itself as clues, and put your best guess in photo_location. If there are no clues, leave photo_location empty and judge rarity for the player's region. Common backyard species are "common"; seasonal or habitat-limited species are "uncommon"; species most local birders rarely see are "rare"; out-of-range birds are "vagrant".

If there is no bird, set is_bird false, scores 0, species empty, and give a playful critique.
The critique should mention the single biggest thing that would improve the shot. Keep it under 30 words.`;

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n || 0)));

function score(g: any) {
  if (!g.is_bird) {
    return { framing: 0, clarity: 0, pose: 0, flock: 0, cameo: 0, style: 0, base: 0, rarityMult: 1, penaltyMult: 0, total: 0, flags: ["no_bird"] };
  }
  const framing = clamp(g.framing, 0, 25);
  const clarity = clamp(g.clarity, 0, 20);
  const pose = clamp(g.pose, 0, 25);
  const n = g.bird_count || 1;
  const flock = n >= 5 ? 15 : n >= 3 ? 10 : n === 2 ? 5 : 0;
  const cameoCount = Array.isArray(g.cameo_animals) ? g.cameo_animals.length : 0;
  const cameo = Math.min(15, cameoCount * 5 + (g.cameo_interaction && cameoCount ? 5 : 0));
  const style = (g.golden_hour ? 5 : 0) + (g.natural_habitat ? 5 : 0);
  const base = framing + clarity + pose + flock + cameo + style;
  const rarityMult = ({ common: 1, uncommon: 1.25, rare: 1.5, vagrant: 2 } as Record<string, number>)[g.rarity] ?? 1;
  const flags: string[] = [];
  let penaltyMult = 1;
  if (g.fake) { penaltyMult *= 0.1; flags.push("fake"); }
  if (g.screen_photo) { penaltyMult *= 0.5; flags.push("screen"); }
  if (g.captive) { penaltyMult *= 0.5; flags.push("captive"); }
  if (g.golden_hour) flags.push("golden_hour");
  if (g.natural_habitat) flags.push("natural_habitat");
  const total = Math.round(base * rarityMult * penaltyMult);
  return { framing, clarity, pose, flock, cameo, style, base, rarityMult, penaltyMult, total, flags };
}

// Optional photo location/date from the browser (EXIF GPS or the phone). Coordinates are rounded to
// 2 decimals (~1 km) here too, so precise coordinates are never stored even if a client sends them.
function readLocation(b: any) {
  const lat = Number(b?.lat), lng = Number(b?.lng);
  const hasCoords = b?.lat != null && b?.lng != null && Number.isFinite(lat) && Number.isFinite(lng) &&
    Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
  const source = hasCoords && ["photo_gps", "device"].includes(b?.location_source) ? b.location_source as string : null;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  let taken_at: string | null = null;
  if (typeof b?.taken_at === "string") {
    const t = new Date(b.taken_at);
    // ignore junk, future dates (small clock-skew allowance) and pre-digital-camera dates
    if (!isNaN(t.getTime()) && t.getTime() <= Date.now() + 10 * 60 * 1000 && t.getUTCFullYear() >= 1990) taken_at = t.toISOString();
  }
  return {
    lat: source ? r2(lat) : null,
    lng: source ? r2(lng) : null,
    source,
    taken_at,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    // Read the body first: responding before consuming a large upload can stall the connection
    const body = await req.json();
    const { image_base64, media_type = "image/jpeg", region = "Central Texas" } = body;
    const loc = readLocation(body);

    // Who is snapping? Verify the player's access token; their profile username is the display name.
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "Please log in to snap." }, 401);
    const { data: auth, error: authError } = await supabase.auth.getUser(token);
    if (authError || !auth?.user) return json({ error: "Please log in to snap." }, 401);
    const userId = auth.user.id;

    const { data: profile } = await supabase.from("profiles").select("username").eq("id", userId).maybeSingle();
    const name = String(profile?.username ?? auth.user.user_metadata?.username ?? "").trim().slice(0, 24);
    if (!name) return json({ error: "Please log in to snap." }, 401);

    // Rate limit before spending on storage or the judge
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count, error: countError } = await supabase.from("snaps")
      .select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", since);
    if (countError) throw new Error(`rate check failed: ${countError.message}`);
    if ((count ?? 0) >= 20) return json({ error: "Professor Wren needs a break. Max 20 snaps per hour." }, 429);

    if (!image_base64 || typeof image_base64 !== "string") return json({ error: "image_base64 is required" }, 400);
    if (!["image/jpeg", "image/png", "image/webp"].includes(media_type)) return json({ error: "unsupported image type" }, 400);
    if (image_base64.length > 8_000_000) return json({ error: "image too large" }, 413);

    const bytes = Uint8Array.from(atob(image_base64), (c) => c.charCodeAt(0));
    const ext = media_type.split("/")[1];
    const path = `${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${ext}`;

    const [upload, msg] = await Promise.all([
      supabase.storage.from("snaps").upload(path, bytes, { contentType: media_type }),
      anthropic.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 4000,
        system: SYSTEM,
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        messages: [{
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type, data: image_base64 } },
            { type: "text", text: [
              loc.lat != null
                ? `Photo taken at approximately ${loc.lat}, ${loc.lng} (source: ${loc.source === "photo_gps" ? "photo GPS" : "phone location"}). Judge rarity for that place and the month it was taken. Set photo_location to the place name (city/park, region).`
                : `Player's home region (fallback for rarity): ${String(region).slice(0, 60)}.`,
              `Month taken: ${(loc.taken_at ? new Date(loc.taken_at) : new Date()).toLocaleString("en-US", { month: "long", timeZone: "UTC" })}.`,
              "Grade this snap.",
            ].join(" ") },
          ],
        }],
      } as any),
    ]);

    if (upload.error) throw new Error(`upload failed: ${upload.error.message}`);
    if (msg.stop_reason === "refusal") return json({ error: "The judge declined to grade this photo." }, 422);
    const text = msg.content.find((b: any) => b.type === "text") as any;
    if (!text) throw new Error("grader returned no result");
    const g = JSON.parse(text.text);
    const s = score(g);

    const row = {
      player: name,
      user_id: userId,
      image_path: path,
      region,
      is_bird: !!g.is_bird,
      species_common: g.is_bird ? g.species_common || null : null,
      species_scientific: g.is_bird ? g.species_scientific || null : null,
      id_confidence: g.id_confidence,
      bird_count: g.is_bird ? Math.max(1, g.bird_count || 1) : 0,
      behavior: g.behavior,
      cameo_animals: g.cameo_animals ?? [],
      cameo_interaction: !!g.cameo_interaction,
      rarity: g.is_bird ? g.rarity : null,
      photo_location: g.photo_location || null,
      lat: loc.lat,
      lng: loc.lng,
      location_source: loc.source,
      taken_at: loc.taken_at,
      flags: s.flags,
      critique: g.critique,
      framing: s.framing,
      clarity: s.clarity,
      pose: s.pose,
      flock: s.flock,
      cameo: s.cameo,
      style: s.style,
      base_score: s.base,
      rarity_multiplier: s.rarityMult,
      penalty_multiplier: s.penaltyMult,
      total: s.total,
    };

    const { data, error } = await supabase.from("snaps").insert(row).select().single();
    if (error) throw new Error(`save failed: ${error.message}`);

    // Is this a new species record?
    const { data: top } = data.species_common
      ? await supabase.from("snaps").select("id").eq("species_common", data.species_common).order("total", { ascending: false }).limit(1).single()
      : { data: null };

    // Pre-write the Fielddex entry for new species so the grid shows its type icons right away
    if (data.species_common) {
      const warm = fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/species-info`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: data.species_common }),
      }).catch(() => {});
      // @ts-ignore EdgeRuntime is provided by the Supabase runtime
      if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(warm);
    }

    // Reveal info: is this the first snap of the species ever, or the player's first of it, and its Fielddex number
    let new_species = false, first_for_player = false, dex_no: number | null = null;
    if (data.species_common) {
      const [{ count: total }, { count: mine }, { data: dex }] = await Promise.all([
        supabase.from("snaps").select("id", { count: "exact", head: true }).eq("species_common", data.species_common),
        supabase.from("snaps").select("id", { count: "exact", head: true }).eq("species_common", data.species_common).eq("user_id", data.user_id),
        supabase.from("species_summary").select("dex_no").eq("species_common", data.species_common).maybeSingle(),
      ]);
      new_species = total === 1;
      first_for_player = mine === 1;
      dex_no = dex?.dex_no ?? null;
    }

    return json({ snap: data, species_record: top?.id === data.id, new_species, first_for_player, dex_no });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
