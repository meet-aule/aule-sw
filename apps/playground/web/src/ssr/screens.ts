// screens.js as the build's prerender sees it (vite.config.ts): there is no
// page, so no screen shows, nothing is listened to, and the account is signed
// out, as the markup is written for.
const nothing = () => {};
const stop = () => nothing;

export const onShow = stop;
export const onHide = stop;
export const onAccount = stop;
export const getAccount = () => ({ signed_in: false });
export const setAccount = nothing;
export const current = () => null;
export const sessionAddress = () => "./";
export const landing = () => null;
export const addressedStudent = () => null;
export const go = nothing;
export const back = nothing;
export const need = nothing;
