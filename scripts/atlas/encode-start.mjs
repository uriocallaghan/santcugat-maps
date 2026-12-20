// Conserva el fitxer de captura complet fora del web.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
const [cache]=process.argv.slice(2);
const {boot,selected}=JSON.parse(readFileSync(cache+'/captures.json'));
const frames=[],desktopFrames=[],portraitFrames=[];
const digest=createHash('sha256');
mkdirSync(cache+'/opening/views',{recursive:true});
mkdirSync(cache+'/opening/phone/views',{recursive:true});
for(const {key,hash,desktopOnly} of selected){
  const src=cache+'/frames/'+hash+'.webp';
  const save=(file,data)=>{
    digest.update(file).update(data);
    writeFileSync(cache+'/opening/'+file+'.webp',data);
  };
  save(key,await sharp(src).resize(896,504).webp({quality:66,effort:4}).toBuffer());
  (desktopOnly?desktopFrames:frames).push(key);
  if(!desktopOnly && portraitFrames.length<Math.min(104,450-selected.length)){
    save('phone/'+key,await sharp(src).extract({left:434,top:0,width:412,height:720}).webp({quality:72}).toBuffer());
    portraitFrames.push(key);
  }
}
const opening={frames,desktopFrames,portraitFrames,revision:digest.digest('hex').slice(0,16)};
writeFileSync(cache+'/config-frames.json',JSON.stringify({...boot,opening}));
