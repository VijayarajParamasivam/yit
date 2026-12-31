// A queue of 100 songs from one request: node test/long.mjs <prepared home>. Looks up only a handful on YouTube.
import { connect, wait } from "./client.mjs";
const y = await connect(process.argv[2]); let bad = 0;
const ok = (n, p, i) => { if (!p) bad++; console.log(p ? "PASS" : "FAIL", n, p ? "" : JSON.stringify(i).slice(0, 700)); };
const artists = { Coldplay: ["Yellow", "Paradise", "Fix You", "Clocks", "The Scientist", "Viva La Vida", "Magic", "Sparks", "Hymn for the Weekend", "Adventure of a Lifetime"],
  Adele: ["Hello", "Skyfall", "Rolling in the Deep", "Someone Like You", "Easy On Me", "Set Fire to the Rain", "When We Were Young", "Rumour Has It", "Turning Tables", "Oh My God"],
  "Ed Sheeran": ["Perfect", "Photograph", "Shape of You", "Castle on the Hill", "Bad Habits", "Shivers", "Thinking Out Loud", "Happier", "Galway Girl", "Sing"],
  "Bruno Mars": ["Grenade", "Just the Way You Are", "Locked Out of Heaven", "Treasure", "When I Was Your Man", "The Lazy Song", "24K Magic", "Marry You", "Talking to the Moon", "Finesse"],
  "The Weeknd": ["Blinding Lights", "Starboy", "Save Your Tears", "The Hills", "Die For You", "Often", "Reminder", "I Feel It Coming", "Out of Time", "Earned It"],
  "Imagine Dragons": ["Believer", "Thunder", "Demons", "Radioactive", "Bones", "Enemy", "Natural", "Whatever It Takes", "Bad Liar", "Sharks"],
  "Taylor Swift": ["Style", "Blank Space", "Love Story", "Cardigan", "Willow", "Fearless", "Mine", "Karma", "Lover", "August"],
  Eminem: ["Lose Yourself", "Without Me", "Mockingbird", "Rap God", "Stan", "Not Afraid", "The Real Slim Shady", "Houdini", "Venom", "Godzilla"],
  Rihanna: ["Umbrella", "Diamonds", "Work", "Stay", "We Found Love", "Disturbia", "SOS", "Needed Me", "Only Girl", "Man Down"],
  "Dua Lipa": ["Levitating", "New Rules", "Houdini", "Physical", "IDGAF", "Training Season", "Break My Heart", "Illusion", "Be the One", "Love Again"] };
const names = Object.values(artists)[0].flatMap((_, i) => Object.entries(artists).map(([a, s]) => `${a} - ${s[i]}`)); // 100, artists mixed
names[7] = "https://www.youtube.com/watch?v=aaaaaaaaaaa"; // a dead link shortly after the start
const T = (r) => r.now_playing?.title || "", c = (action, value) => y.call("control", { action, ...(value !== undefined && { value }) });
let r = await y.call("play", { songs: names });
console.log(`100 songs answered in ${r.ms} ms`);
ok("plays the first and queues all 100", r.state === "playing" && /yellow/i.test(T(r)) && r.up_next_total >= 97 && r.up_next.length === 20, r);
r = await y.call("play", { songs: [...names, "adele - HELLO"].slice(1, 101), when: "end" }); ok("adds a long list at the end", r.added >= 98 && r.up_next_total >= 195, r);
r = await c("clear_queue"); ok("clears it", !r.up_next.length && !r.up_next_total, r);
r = await y.call("play", { songs: names }); let last = T(r), seen = [last];
for (let i = 0; i < 7; i++) { await wait(3000); r = await c("next"); console.log(`  next: ${r.ms} ms ${r.state} ${T(r)}`); ok("moves on", r.state === "playing" && T(r) !== last && !seen.includes(T(r)), r); last = T(r); seen.push(last); }
ok("the dead link was passed over", r.up_next_total >= 90 && !r.problem, r);
r = await y.call("rate", { rating: "block_artist", artist: "Eminem" }); r = await y.call("status"); ok("blocking an artist clears songs not looked up yet", !r.up_next.some((t) => /eminem/i.test(t)) && r.up_next_total < 90, r);
const b = await connect(process.argv[2]); const s = await b.call("status"); await wait(2500); await y.close(); await wait(3500);
r = await b.call("status"); ok("the queue survives this app closing", r.state === "playing" && r.up_next_total === s.up_next_total && T(r) === T(s), { r, s });
r = await b.call("control", { action: "next" }); ok("and goes on from there", r.state === "playing" && T(r) !== T(s), r);
await b.call("control", { action: "stop" }); await b.close();
console.log(bad ? `${bad} FAILED` : "all long queue checks pass", y.log().trim(), b.log().trim()); process.exit(bad ? 1 : 0);
