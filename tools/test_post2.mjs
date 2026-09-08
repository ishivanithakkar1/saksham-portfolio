async function testPost2() {
  const url = 'https://www.instagram.com/p/DUxoXUCjUHK/';
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }
  });
  const html = await res.text();
  const scontent = [...html.matchAll(/(https?:\\\/\\\/[^\s"'>]+scontent[^\s"'>]+|https?:\/\/[^\s"'>]+scontent[^\s"'>]+)/g)]
    .map(m => m[1].replace(/\\\//g, '/').replace(/\\u0026/g, '&').replace(/&amp;/g, '&'));
  
  // Look for 634831855
  const matches = scontent.filter(u => u.includes('634831855'));
  console.log('Matches for 634831855:', matches.length);
  matches.forEach(m => console.log(' ->', m.substring(0, 140)));
}

testPost2().catch(console.error);
