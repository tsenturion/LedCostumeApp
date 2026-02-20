const fs = require('fs');
const path = require('path');

const appDir = path.resolve(__dirname, '../../release/app');
const appDistDir = path.join(appDir, 'dist');
const appPackagePath = path.join(appDir, 'package.json');

const appPackageTemplate = {
  name: 'electron-react-boilerplate',
  version: '4.6.0',
  description: 'A foundation for scalable desktop apps',
  license: 'MIT',
  author: {
    name: 'Electron React Boilerplate Maintainers',
    email: 'electronreactboilerplate@gmail.com',
    url: 'https://github.com/electron-react-boilerplate',
  },
  main: './dist/main/main.js',
  scripts: {
    rebuild: 'node -r ts-node/register ../../.erb/scripts/electron-rebuild.js',
    postinstall: 'npm run rebuild && npm run link-modules',
    'link-modules':
      'node -r ts-node/register ../../.erb/scripts/link-modules.ts',
  },
  dependencies: {},
};

const ensureDir = (dirPath) => {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
};

const ensureReleaseApp = () => {
  ensureDir(appDir);
  ensureDir(appDistDir);

  if (!fs.existsSync(appPackagePath)) {
    fs.writeFileSync(
      appPackagePath,
      `${JSON.stringify(appPackageTemplate, null, 2)}\n`,
      'utf8',
    );
    console.log(`Создан файл ${appPackagePath}`);
    return;
  }

  try {
    JSON.parse(fs.readFileSync(appPackagePath, 'utf8'));
  } catch (_error) {
    fs.writeFileSync(
      appPackagePath,
      `${JSON.stringify(appPackageTemplate, null, 2)}\n`,
      'utf8',
    );
    console.log(`Исправлен поврежденный файл ${appPackagePath}`);
  }
};

ensureReleaseApp();
