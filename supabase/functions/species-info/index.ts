// Fielddex entry for a species: returns the cached entry, or asks Claude to write one.
// Only species that someone has actually snapped can be looked up.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const anthropic = new Anthropic();
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const GROUPS = ["songbird", "raptor", "owl", "waterfowl", "wader", "shorebird", "seabird", "woodpecker", "hummingbird", "gamebird", "dove", "corvid", "aerialist", "parrot", "other"];
const HABITATS = ["forest", "grassland", "wetland", "coast", "desert", "urban", "mountain"];
const FIELDS = ["bird_group", "habitats", "family", "size", "habitat", "range", "diet", "voice", "conservation", "fun_facts", "photo_tip"];
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: FIELDS,
  properties: {
    bird_group: {
      type: "string", enum: GROUPS,
      description: "songbird=perching birds that sing; raptor=hawks, eagles, falcons, vultures; wader=herons, egrets, cranes, ibises, flamingos; shorebird=sandpipers, plovers; seabird=gulls, terns, pelicans, cormorants; corvid=crows, ravens, jays, magpies; aerialist=swifts, swallows, nightjars; dove=pigeons and doves; gamebird=turkeys, quail, grouse, chickens",
    },
    habitats: { type: "array", items: { type: "string", enum: HABITATS }, description: "1-3 habitats where it is most often seen, most typical first" },
    family: { type: "string", description: "Common family name, e.g. 'Cardinals and allies (Cardinalidae)'" },
    size: { type: "string", description: "Length and weight in imperial with metric, e.g. '8.5 in (22 cm) · 1.5 oz (42 g)'" },
    habitat: { type: "string", description: "Where it's commonly found, one sentence" },
    range: { type: "string", description: "Geographic range and migration, one sentence" },
    diet: { type: "string", description: "A few words" },
    voice: { type: "string", description: "What its song or call sounds like, with a memorable mnemonic if one exists" },
    conservation: { type: "string", description: "IUCN status, e.g. 'Least Concern'" },
    fun_facts: { type: "array", items: { type: "string" }, description: "Exactly 3 surprising, accurate facts, one sentence each" },
    photo_tip: { type: "string", description: "Professor Wren's tip for a high-scoring Feather Frame photo of this bird: where/when to find it and what behavior to catch. One or two sentences, warm and theatrical." },
  },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const { name } = await req.json();
    const species = String(name ?? "").trim().slice(0, 80);
    if (!species) return json({ error: "name is required" }, 400);

    const { data: cached } = await supabase.from("species_info").select("*").eq("species_common", species).maybeSingle();
    if (cached?.bird_group) return json({ info: cached });

    const { data: seen } = await supabase.from("snaps").select("species_scientific")
      .eq("species_common", species).eq("is_bird", true).limit(1).maybeSingle();
    if (!seen) return json({ error: "Nobody has snapped this species yet." }, 404);

    const msg = await anthropic.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      system: "You write entries for the Fielddex, the field guide inside Feather Frame, a bird photography game. Be accurate (these are real birds), vivid, and concise. Fun facts should make a casual player say 'no way!'.",
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: `Write the Fielddex entry for: ${species}${seen.species_scientific ? ` (${seen.species_scientific})` : ""}.` }],
    } as any);
    if (msg.stop_reason === "refusal") return json({ error: "No entry available." }, 422);
    const text = msg.content.find((b: any) => b.type === "text") as any;
    const g = JSON.parse(text.text);

    const row = {
      species_common: species,
      species_scientific: seen.species_scientific,
      ...Object.fromEntries(FIELDS.map((f) => [f, g[f]])),
      fun_facts: (g.fun_facts ?? []).slice(0, 3),
      habitats: (g.habitats ?? []).slice(0, 3),
    };
    await supabase.from("species_info").upsert(row, { onConflict: "species_common" });
    const { data: saved } = await supabase.from("species_info").select("*").eq("species_common", species).single();
    return json({ info: saved ?? row });
  } catch (e) {
    console.error(e);
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
