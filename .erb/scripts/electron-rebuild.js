import { execSync } from 'child_process';
import fs from 'fs';
import webpackPaths from '../configs/webpack.paths';

const readDependencies = () => {
  const appPackagePath = `${webpackPaths.appPath}/package.json`;
  if (!fs.existsSync(appPackagePath)) {
    return {};
  }

  try {
    const payload = JSON.parse(fs.readFileSync(appPackagePath, 'utf8'));
    return payload?.dependencies || {};
  } catch (_error) {
    return {};
  }
};

const dependencies = readDependencies();

if (
  Object.keys(dependencies || {}).length > 0 &&
  fs.existsSync(webpackPaths.appNodeModulesPath)
) {
  const electronRebuildCmd =
    '../../node_modules/.bin/electron-rebuild --force --types prod,dev,optional --module-dir .';
  const cmd =
    process.platform === 'win32'
      ? electronRebuildCmd.replace(/\//g, '\\')
      : electronRebuildCmd;
  execSync(cmd, {
    cwd: webpackPaths.appPath,
    stdio: 'inherit',
  });
}
