// S2-09：窗口状态持久化。纯文件逻辑、不依赖 electron（显示器工作区由调用方传入），便于用临时目录做单元测试。
const fs = require('fs');
const path = require('path');

const MIN_WINDOW_WIDTH = 420;
const MIN_WINDOW_HEIGHT = 420;
const WINDOW_STATE_FILENAME = 'window-state.json';

function windowStatePath(userDataPath) {
  return path.join(userDataPath, WINDOW_STATE_FILENAME);
}

// 读取失败、字段非法或窗口完全落在所有显示器之外时返回 null，由调用方回退默认尺寸。
function loadWindowState({ file, displays }) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (![state.x, state.y, state.width, state.height].every(Number.isFinite)) return null;
    const display = displays.find(({ workArea }) =>
      state.x < workArea.x + workArea.width && state.x + state.width > workArea.x &&
      state.y < workArea.y + workArea.height && state.y + state.height > workArea.y
    );
    if (!display) return null;
    const area = display.workArea;
    const width = Math.max(MIN_WINDOW_WIDTH, Math.min(state.width, area.width));
    const height = Math.max(MIN_WINDOW_HEIGHT, Math.min(state.height, area.height));
    return {
      x: Math.max(area.x, Math.min(state.x, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(state.y, area.y + area.height - height)),
      width, height, maximized: state.maximized === true
    };
  } catch { return null; }
}

// snapshot 延迟取值：窗口已销毁等异常与写盘失败一样只记录不抛出，不阻断关闭流程。
function saveWindowState({ file, snapshot }) {
  const temporary = `${file}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify(snapshot()), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) { console.error('Failed to save window state', error); }
}

module.exports = { MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT, WINDOW_STATE_FILENAME, windowStatePath, loadWindowState, saveWindowState };
