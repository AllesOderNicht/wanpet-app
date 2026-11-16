/** Metro normalizes ../ URL segments before serving assets outside the app package.
 * Its encoded path route keeps the workspace path intact; release bundles use local files.
 */
export function metroAssetUri(uri: string, server: string): string {
  const suffix = uri.slice(server.length), split = suffix.indexOf('?');
  const pathname = split < 0 ? suffix : suffix.slice(0, split);
  if (!uri.startsWith(server) || !pathname.startsWith('assets/') || !pathname.includes('../')) return uri;
  const query = split < 0 ? '' : '&' + suffix.slice(split + 1);
  return server + 'assets/?unstable_path=' + encodeURIComponent(pathname.slice('assets/'.length)) + query;
}
export function installMetroAssets() {
  if (!__DEV__) return;
  const resolveAssetSource = require('react-native/Libraries/Image/resolveAssetSource').default;
  resolveAssetSource.addCustomSourceTransformer((resolver: { serverUrl: string | null; isLoadedFromServer(): boolean; assetServerURL(): { uri: string } }) => {
    if (!resolver.serverUrl || !resolver.isLoadedFromServer()) return null;
    const source = resolver.assetServerURL(), uri = metroAssetUri(source.uri, resolver.serverUrl);
    return uri === source.uri ? null : { ...source, uri };
  });
}
