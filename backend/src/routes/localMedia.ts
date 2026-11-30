// Dev only: serves images from the local media store (MEDIA_LOCAL_DIR, see
// services/blobStore.ts). A link is good only with the signature and expiry
// the server put in it, so this needs no login, like a signed bucket URL.
// Mounted only when the local store is on; prod never has it.
import { Router } from 'express';
import { localMediaFile } from '../services/blobStore.js';

const router = Router();

router.get(/^\/media\/local\/(img\/[0-9a-f]{2}\/[0-9a-f]{64}\.[a-z]{3,4})$/, (req, res) => {
  const key = (req.params as Record<string, string>)[0];
  const f = localMediaFile(key, req.query.exp, req.query.sig);
  if (!f) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Type', f.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(f.path, { dotfiles: 'deny' });
});

export default router;
