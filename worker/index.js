// Serves site/ as static files. www.barbican.estate redirects to the bare domain.
import replaced from '../data/replaced.json';

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.hostname === 'www.barbican.estate') {
      url.hostname = 'barbican.estate';
      return Response.redirect(url.toString(), 301);
    }
    // An agent can give a flat a new id. Its old page address goes to the new one.
    const now = replaced[url.pathname.split('/')[1]];
    if (now) return Response.redirect(`${url.origin}/${now}/`, 301);
    return env.ASSETS.fetch(req);
  },
};
