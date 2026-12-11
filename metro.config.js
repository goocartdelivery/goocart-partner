const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

// Keep this nested checkout isolated from the customer app's Metro config.
const config = getDefaultConfig(__dirname);
const originalResolveRequest = config.resolver?.resolveRequest;
config.watchFolders = [__dirname];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, "node_modules"),
  path.resolve(__dirname, "../node_modules"),
];
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === "web" && moduleName === "@msg91comm/sendotp-react-native") {
    return { type: "sourceFile", filePath: path.join(__dirname, "web-stubs/msg91-sendotp.ts") };
  }
  return originalResolveRequest
    ? originalResolveRequest(context, moduleName, platform)
    : context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
