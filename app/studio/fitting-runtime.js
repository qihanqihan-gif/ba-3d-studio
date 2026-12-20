// The preview iframe and free stage already have a Three import map.
// The cafe and motion room use model-viewer's copy instead.
const viewer=globalThis.ModelViewerElement
export const T=viewer ? viewer.Fitting : await import('three')
if(!T)throw Error('当前渲染器版本不支持场内换身')
export async function loader(){
 const Loader=T.GLTFLoader || (await import('/vendor/GLTFLoader.js')).GLTFLoader
 return new Loader()
}
