import { createRequire } from 'node:module';

const require = createRequire(`${process.cwd()}/package.json`);

const config = {
  plugins: { [require.resolve('@tailwindcss/postcss')]: {} },
};

export default config;
