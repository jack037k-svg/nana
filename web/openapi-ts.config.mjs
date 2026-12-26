export default {
  input: '../api/openapi.yaml',
  output: {
    path: 'src/api/generated',
  },
  plugins: [
    '@hey-api/typescript',
    '@hey-api/sdk',
    '@hey-api/client-fetch',
  ],
};
