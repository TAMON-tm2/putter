// GitHub Pages で出すときだけ、住所の前に /リポジトリ名 を付ける（BASE_URL を渡したときだけ効く）
// 渡さないとき（Expo Go や expo.app 版）は app.json のまま
module.exports = ({ config }) => ({
  ...config,
  experiments: { ...(config.experiments || {}), ...(process.env.BASE_URL ? { baseUrl: process.env.BASE_URL } : {}) },
});
