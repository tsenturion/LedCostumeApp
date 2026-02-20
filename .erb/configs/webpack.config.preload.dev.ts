import path from 'path';
import webpack from 'webpack';
import { merge } from 'webpack-merge';
import { BundleAnalyzerPlugin } from 'webpack-bundle-analyzer';
import baseConfig from './webpack.config.base';
import webpackPaths from './webpack.paths';
import checkNodeEnv from '../scripts/check-node-env';

// Когда запущен ESLint-сервер, NODE_ENV может не проставиться корректно.
// Здесь дополнительно проверяем, что конфиг разработки не запущен как production.
if (process.env.NODE_ENV === 'production') {
  checkNodeEnv('development');
}

const configuration: webpack.Configuration = {
  devtool: 'inline-source-map',

  mode: 'development',

  target: 'electron-preload',

  entry: path.join(webpackPaths.srcMainPath, 'preload.ts'),

  output: {
    path: webpackPaths.dllPath,
    filename: 'preload.js',
    library: {
      type: 'umd',
    },
  },

  plugins: [
    new BundleAnalyzerPlugin({
      analyzerMode: process.env.ANALYZE === 'true' ? 'server' : 'disabled',
    }),

    /**
     * Создаем глобальные константы, которые задаются во время сборки.
     *
     * Это позволяет различать поведение отладочной и релизной сборок.
     *
     * По умолчанию используем NODE_ENV='development'.
     * При необходимости можно переопределить через переменные окружения npm-скриптов.
     */
    new webpack.EnvironmentPlugin({
      NODE_ENV: 'development',
    }),

    new webpack.LoaderOptionsPlugin({
      debug: true,
    }),
  ],

  /**
   * Отключаем обработку __dirname и __filename со стороны webpack.
   * При запуске бандла в node.js будут использованы стандартные значения node.js.
   * Подробности: https://github.com/webpack/webpack/issues/2010
   */
  node: {
    __dirname: false,
    __filename: false,
  },

  watch: true,
};

export default merge(baseConfig, configuration);
