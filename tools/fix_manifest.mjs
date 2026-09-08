/**
 * Fix manifest.json + update works.json + rebuild catalogue.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = "d:\\Projects\\Saksham\\Portfolio website\\saksham-portfolio-main";
const MANIFEST = ROOT + "\\assets\\artwork\\manifest.json";
const WORKS_JSON = ROOT + "\\content\\works.json";

const manifest = JSON.parse(await readFile(MANIFEST, "utf8"));
const editorial = JSON.parse(await readFile(WORKS_JSON, "utf8"));

console.log("manifest.works:", manifest.works?.length ?? 0);
console.log("manifest.artworks:", manifest.artworks?.length ?? 0);

// Convert manifest.works -> manifest.artworks
if (manifest.works?.length > 0) {
  manifest.artworks = manifest.artworks || [];
  const existingSlugs = new Set(manifest.artworks.map(a => a.slug));
  
  for (const w of manifest.works) {
    if (existingSlugs.has(w.slug)) continue;
    const files = [];
    if (w.images?.full) files.push({ file: w.images.full.replace("assets/artwork/",""), bytes: 0 });
    for (const [fmt, variants] of Object.entries(w.images?.formats ?? {})) {
      for (const v of variants) files.push({ file: v.file, bytes: v.bytes, width: v.width });
    }
    const palette = (w.palette || []).map((hex, i) => {
      const r = parseInt(hex.slice(1,3),16)/255, g = parseInt(hex.slice(3,5),16)/255, b = parseInt(hex.slice(5,7),16)/255;
      const lt = 0.2126*r+0.7152*g+0.0722*b;
      const mx=Math.max(r,g,b),mn=Math.min(r,g,b), ch=(mx-mn)/2;
      const h = mx===mn?0:mx===r?((g-b)/(mx-mn)*60+360)%360:mx===g?(b-r)/(mx-mn)*60+120:(r-g)/(mx-mn)*60+240;
      return { hex, weight: i===0?0.45:0.1, hue: Math.round(h*10)/10, chroma: Math.round(ch*1000)/1000, lightness: Math.round(lt*1000)/1000 };
    });
    manifest.artworks.push({ slug: w.slug, seriesId: w.series, title: w.title, width: w.pixels?.width??640, height: w.pixels?.height??640, aspectRatio: Number((w.aspectRatio??1).toFixed(6)), palette, lqip: w.lqip??null, files });
    existingSlugs.add(w.slug);
  }
  console.log("artworks now:", manifest.artworks.length);
}

// Add new series
const seriesIds = new Set(manifest.series.map(s => s.id));
const newSeries = [
  {id:"pencil-portrait",name:"Pencil Portraits",statement:"Graphite and pencil portraits — each line a decision about what to leave in and what to leave out.",medium:"Graphite and pencil on cartridge paper",defaultAspect:1.0,palettes:[]},
  {id:"pen-portrait",name:"Pen Portraits",statement:"Ball-point and ink pen portraits — the irreversibility of ink is its discipline. Every stroke commits.",medium:"Ball-point pen and ink on paper",defaultAspect:1.0,palettes:[]},
  {id:"pen-art",name:"Pen Art",statement:"Pen and ink works — skulls, eagles, figures, and symbols drawn in a single committed medium.",medium:"Pen and ink on paper",defaultAspect:1.0,palettes:[]},
  {id:"canvas-painting",name:"Canvas Paintings",statement:"Acrylic paintings on canvas — colour, texture, and form built up in layers.",medium:"Acrylic on canvas",defaultAspect:1.0,palettes:[]},
  {id:"anime-art",name:"Anime and Character Art",statement:"Detailed character studies from anime and manga, rendered with the same rigour as any other subject.",medium:"Pen and ink on paper",defaultAspect:1.0,palettes:[]},
  {id:"other-art",name:"Other Works",statement:"Works that resist a single category — glitch effects, mixed media, and experimental pieces.",medium:"Mixed media",defaultAspect:1.0,palettes:[]},
];
for (const s of newSeries) { if (!seriesIds.has(s.id)) manifest.series.push(s); }

await writeFile(MANIFEST, JSON.stringify(manifest, null, 2));
console.log("manifest.json updated");

// Update works.json editorial
const artworkEditorial = {
  "pencil-portrait-1": {title:"Mother's Day Portrait",year:2026,note:"Not just a sketch, a little piece of my heart on paper for the woman who means everything.",longEdgeCm:40},
  "canvas-painting-1": {title:"Mahashivratri",year:2026,note:"A devotional work made for Mahashivratri. Shivoham.",longEdgeCm:40},
  "canvas-painting-2": {title:"Shree Jalaram Bapa",year:2025,note:"Acrylic monochrome canvas painting of Shree Jalaram Bapa. Commission work.",longEdgeCm:50},
  "pen-portrait-1": {title:"Jake Gyllenhaal",year:2024,note:"Pen sketch portrait. Ball-point on paper.",longEdgeCm:40},
  "canvas-painting-3": {title:"Jaguar",year:2024,note:"Acrylic canvas painting of a jaguar. Bold and graphic.",longEdgeCm:40},
  "canvas-painting-4": {title:"Itachi — Amaterasu",year:2024,note:"Canvas painting of Itachi Uchiha invoking Amaterasu.",longEdgeCm:40},
  "pencil-portrait-2": {title:"Shri Ram",year:2024,note:"Graphite portrait made at the time of Pran Pratishtha, Ayodhya 2024.",longEdgeCm:40},
  "pencil-portrait-3": {title:"Eminem",year:2022,note:"Graphite portrait with full progress documentation.",longEdgeCm:40},
  "pen-portrait-2": {title:"Post Malone",year:2021,note:"Portrait of Post Malone — vector-style pen work.",longEdgeCm:40},
  "anime-art-1": {title:"Boruto — Jougan",year:2021,note:"Boruto: Naruto Next Generations. The Jougan eye, rendered in fine detail.",longEdgeCm:30},
  "pen-art-1": {title:"Bob Marley — Skull",year:2020,note:"\"God sent me on earth. He sent me to do something, and nobody can stop me.\" — Bob Marley.",longEdgeCm:40},
  "pencil-portrait-4": {title:"Benedict Cumberbatch",year:2021,note:"Benedict Cumberbatch as Sherlock Holmes. Graphite on paper.",longEdgeCm:40},
  "pen-art-2": {title:"Study Comparison",year:2020,note:"Multiple pen works presented together — a study in style and approach.",longEdgeCm:40},
  "anime-art-2": {title:"Sasuke — Eternal Mangekyou Sharingan",year:2021,note:"Sasuke Uchiha at his peak. Eternal Mangekyou Sharingan, Level 2.",longEdgeCm:40},
  "pen-art-3": {title:"Eagle",year:2020,note:"\"All birds find shelter in rain but the eagle avoids rain by flying above the clouds.\"",longEdgeCm:40},
  "pen-art-4": {title:"Skull Art no. 2",year:2020,note:"White pen on dark paper. The skull as a surface for mark-making.",longEdgeCm:40},
  "other-art-1": {title:"Glitch — Butterfly",year:2020,note:"Glitch effect applied to butterfly art. Digital pen work.",longEdgeCm:40},
  "pen-art-5": {title:"Skull Art no. 1",year:2020,note:"\"Good things take time.\" Skull art — white pen on dark ground.",longEdgeCm:40},
  "pen-art-6": {title:"Jai Bhole",year:2019,note:"\"One of the best artworks done by me. JAI BHOLE.\" Wolf and Shiva — pen on paper.",longEdgeCm:40},
  "pencil-portrait-5": {title:"The Artist",year:2019,note:"\"The artist is not a special kind of person; rather each person is a special kind of artist.\"",longEdgeCm:35},
  "pen-art-7": {title:"Silence is Art",year:2019,note:"\"Let silence be the art you practice.\"",longEdgeCm:40},
  "pen-art-8": {title:"Complex Minds",year:2019,note:"\"Artists are simple people with complex minds.\"",longEdgeCm:40},
};
editorial.works = editorial.works || {};
Object.assign(editorial.works, artworkEditorial);

const roomSlugs = new Set((editorial.rooms||[]).map(r=>r.slug));
const newRooms = [
  {slug:"pencil-portrait",name:"Pencil Portraits",kind:"series",note:"Graphite and pencil portraits.",scaleNote:"Medium works on cartridge paper.",works:["pencil-portrait-1","pencil-portrait-2","pencil-portrait-3","pencil-portrait-4","pencil-portrait-5"]},
  {slug:"pen-portrait",name:"Pen Portraits",kind:"series",note:"Ball-point and ink portraits.",scaleNote:"Medium works on paper.",works:["pen-portrait-1","pen-portrait-2"]},
  {slug:"pen-art",name:"Pen Art",kind:"series",note:"Pen and ink works.",scaleNote:"Medium works on paper.",works:["pen-art-1","pen-art-2","pen-art-3","pen-art-4","pen-art-5","pen-art-6","pen-art-7","pen-art-8"]},
  {slug:"canvas-painting",name:"Canvas Paintings",kind:"series",note:"Acrylic on canvas.",scaleNote:"Canvas, various sizes.",works:["canvas-painting-1","canvas-painting-2","canvas-painting-3","canvas-painting-4"]},
  {slug:"anime-art",name:"Anime and Character Art",kind:"series",note:"Character studies from anime and manga.",scaleNote:"Medium works on paper.",works:["anime-art-1","anime-art-2"]},
  {slug:"other-art",name:"Other Works",kind:"series",note:"Works that resist a single category.",scaleNote:"Mixed media.",works:["other-art-1"]},
];
for (const r of newRooms) { if (!roomSlugs.has(r.slug)) { editorial.rooms=editorial.rooms||[]; editorial.rooms.push(r); } }

await writeFile(WORKS_JSON, JSON.stringify(editorial, null, 2));
console.log("works.json updated");
