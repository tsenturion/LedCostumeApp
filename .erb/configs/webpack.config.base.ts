/**
 * Базовая конфигурация webpack, используемая в остальных конфигах
 */

import webpack from 'webpack';
import TsconfigPathsPlugins from 'tsconfig-paths-webpack-plugin';
import fs from 'fs';
import path from 'path';
import webpackPaths from './webpack.paths';

const readDependenciesFromPackage = (packageJsonPath: string) => {
  if (!fs.existsSync(packageJsonPath)) {
    return {};
  }

  try {
    const rawContent = fs.readFileSync(packageJsonPath, 'utf8');
    const parsed = JSON.parse(rawContent);
    return parsed?.dependencies || {};
  } catch (_error) {
    return {};
  }
};

const appPackageJsonPath = path.resolve(
  __dirname,
  '../../release/app/package.json',
);
const rootPackageJsonPath = path.resolve(__dirname, '../../package.json');
const appDependencies = readDependenciesFromPackage(appPackageJsonPath);
const rootDependencies = readDependenciesFromPackage(rootPackageJsonPath);
const hasAppPackageJson = fs.existsSync(appPackageJsonPath);
const externals = hasAppPackageJson ? appDependencies : rootDependencies;

const configuration: webpack.Configuration = {
  externals: [...Object.keys(externals || {})],

  stats: 'errors-only',

  module: {
    rules: [
      {
        test: /\.[jt]sx?$/,
        exclude: /node_modules/,
        use: {
          loader: 'ts-loader',
          options: {
            // Удалите эту строку, если нужна проверка типов во время webpack-сборки
            transpileOnly: true,
            compilerOptions: {
              module: 'esnext',
            },
          },
        },
      },
    ],
  },

  output: {
    path: webpackPaths.srcPath,
    // Подробности: https://github.com/webpack/webpack/issues/1114
    library: {
      type: 'commonjs2',
    },
  },

  /**
   * Определяем список расширений для резолва модулей.
   */
  resolve: {
    extensions: ['.js', '.jsx', '.json', '.ts', '.tsx'],
    modules: [webpackPaths.srcPath, 'node_modules'],
    // Здесь не нужно добавлять псевдонимы: пути из tsconfig уже зеркалируются
    plugins: [new TsconfigPathsPlugins()],
  },

  plugins: [
    new webpack.EnvironmentPlugin({
      NODE_ENV: 'production',
    }),
  ],
};

export default configuration;
