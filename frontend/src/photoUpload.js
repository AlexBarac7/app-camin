export async function uploadPhoto(file, purpose) {
  const grant = await fetch('/api/photo-uploads', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purpose }),
  });
  if (grant.status === 401) window.location.replace('/autentificare');
  if (!grant.ok) throw new Error(grant.status === 429
    ? 'Ai prea multe fotografii în așteptare. Încearcă mai târziu.'
    : 'Fotografia nu poate fi încărcată momentan. Încearcă din nou.');
  const { id, uploadUrl } = await grant.json();
  const upload = await fetch(uploadUrl, {
    method: 'PUT', credentials: 'omit', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file,
  });
  if (!upload.ok) throw new Error('Fotografia nu a putut fi încărcată. Încearcă din nou.');
  return id;
}
