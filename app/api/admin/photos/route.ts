import { api, HttpError, requireAdmin } from '@/lib/server/http';

export async function POST(request: Request) {
  return api(async () => {
    const { db } = await requireAdmin(request);
    if (Number(request.headers.get('content-length')) > 4500000) throw new HttpError(413, 'Choose a photo smaller than 4 MB.');
    const form = await request.formData();
    const photo = form.get('photo');
    if (!(photo instanceof File) || !['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) || !photo.size || photo.size > 4194304) {
      throw new HttpError(400, 'Choose a JPEG, PNG, or WebP photo smaller than 4 MB.');
    }
    const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[photo.type];
    const path = `${crypto.randomUUID()}.${ext}`;
    const { error } = await db.storage.from('auction-photos').upload(path, photo, { contentType: photo.type, upsert: false });
    if (error) throw new Error('Photo upload failed');
    return { url: db.storage.from('auction-photos').getPublicUrl(path).data.publicUrl };
  });
}
