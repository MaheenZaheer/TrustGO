module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    config: process.env.GOOGLE_MAPS_API_KEY
      ? { googleMaps: { apiKey: process.env.GOOGLE_MAPS_API_KEY } }
      : undefined,
  },
});
