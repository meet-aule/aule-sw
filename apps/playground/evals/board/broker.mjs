const [action, id] = process.argv.slice(2);
if (!(action === 'create' || (action === 'end' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)))) {
  throw Error('Invalid broker operation');
}
const path = action === 'create' ? '/v1/sessions' : '/v1/sessions/' + id + '/end';
const response = await fetch(new URL(path, process.env.AULE_PLATFORM_URL), {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + process.env.AULE_ADMIN_TOKEN, 'Content-Type': 'application/json' },
  body: JSON.stringify(action === 'create' ? { audience: 'operator', language: 'es', progressive_board: true } : {}),
  signal: AbortSignal.timeout(20000),
});
if (!response.ok) throw Error('Platform returned HTTP ' + response.status);
if (action === 'create') process.stdout.write(JSON.stringify(await response.json()));
