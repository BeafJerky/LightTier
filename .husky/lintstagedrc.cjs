module.exports = {
  '*.{js,jsx,ts,tsx}': ['eslint --fix', 'prettier --write'],
  // .npmrc 为 INI 格式而非 JSON，强制 json parser 会解析失败，故从该规则中排除
  '{!(package)*.json,*.code-snippets,.!(browserslist|npm)*rc}': ['prettier --parser json --write'],
  'package.json': ['prettier --write'],
  // frontend/public/ 在 .stylelintignore 中，暂存其中的样式文件时须允许空输入
  '*.vue': ['prettier --write', 'stylelint --fix --allow-empty-input'],
  '*.{scss,less,styl,css,html}': ['stylelint --fix --allow-empty-input', 'prettier --write'],
  '*.md': ['prettier --write']
}
