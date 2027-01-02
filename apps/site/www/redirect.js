export default {
  /** Answers every address on www with the same path and query on the apex. */
  fetch(/** @type {Request} */ request) {
    const { pathname, search } = new URL(request.url);
    return Response.redirect(`https://10db.app${pathname}${search}`, 301);
  },
};
