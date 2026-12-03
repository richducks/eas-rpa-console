// S2-09：依赖组装。集中构造配置存储、结构化日志、运行器/协调器与 IPC 来源策略；不含启动时序与窗口逻辑。
const path = require('path');
const { BrowserWindow } = require('electron');
const { ConfigStore } = require('../core/config');
const { StructuredLogger } = require('../core/logger');
const { ProcessManager } = require('../core/process-manager');
const { FoundationRunner } = require('../core/runner');
const { RunCoordinator } = require('../core/run-coordinator');
const { createSenderPolicy } = require('../core/ipc/sender-policy');

function createAppContext({ dataDirectory, javaAssetRoot, rendererUrl, launchMode, currentPlatform }) {
  const configStore = new ConfigStore(path.join(dataDirectory, 'config.yaml'));
  const logger = new StructuredLogger(path.join(dataDirectory, 'logs'));
  const runner = new FoundationRunner({
    processManager: new ProcessManager(currentPlatform),
    logger,
    emit: payload => BrowserWindow.getAllWindows().forEach(window => window.webContents.send('task:event', payload)),
    assets: { helperJar: path.join(javaAssetRoot, 'attach-helper.jar'), agentJar: path.join(javaAssetRoot, 'datacenter-agent.jar') },
    platform: currentPlatform
  });
  const runCoordinator = new RunCoordinator(runner);
  const senderPolicy = createSenderPolicy({ expectedUrl: rendererUrl });
  return { dataDirectory, javaAssetRoot, launchMode, configStore, logger, runner, runCoordinator, senderPolicy };
}

module.exports = { createAppContext };
