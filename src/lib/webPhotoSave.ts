import {log} from './logger';

export function isAppleMobile():boolean{
    return /iPhone|iPad|iPod/i.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
}
// Safari requires transient activation when calling share(). Render first,
// then present an explicit save button so the call happens in that click.
export function presentPhotoSave(files:File[]):Promise<boolean>{
    return new Promise(resolve=>{
        const dialog=document.createElement('dialog');dialog.className='web-photo-save';
        dialog.setAttribute('aria-label','บันทึกรูปภาพ');
        const heading=document.createElement('h2');heading.textContent='บันทึกรูปภาพ';
        const note=document.createElement('p');note.textContent='กดบันทึกรูปภาพ แล้วเลือก “บันทึกรูปภาพ” (Save Image) ในเมนูแชร์ของ iOS เพื่อเก็บลง Photos';
        const list=document.createElement('div');list.className='web-photo-save-images';
        const urls:string[]=[];
        const makeButton=(label:string,cls:string)=>{const b=document.createElement('button');b.type='button';b.className='btn '+cls;b.textContent=label;return b;};
        const primary=makeButton('บันทึกรูปภาพ','btn-primary'),cancel=makeButton('ยกเลิก','btn-secondary');
        let sharing=false,finished=false;
        const finish=(value:boolean)=>{
            if(finished)return;finished=true;
            dialog.remove();setTimeout(()=>urls.forEach(url=>URL.revokeObjectURL(url)),60000);resolve(value);
        };
        for(const file of files){
            const url=URL.createObjectURL(file);urls.push(url);
            const img=document.createElement('img');img.src=url;img.alt=file.name;list.append(img);
        }
        const fallback=()=>{
            note.textContent='อุปกรณ์นี้ไม่รองรับการแชร์ไฟล์ภาพ กดค้างบนรูปเพื่อเลือกบันทึกรูปภาพ หรือดาวน์โหลดเป็นไฟล์';
            primary.textContent='เสร็จแล้ว';
            primary.onclick=()=>finish(true);
            if(!dialog.querySelector('.web-photo-download')){
                const button=makeButton('ดาวน์โหลดเป็นไฟล์','btn-secondary');button.classList.add('web-photo-download');
                button.onclick=()=>{
                    // A fresh gesture for each file is safest on Safari.
                    const index=Number(button.dataset.index??0);
                    const a=document.createElement('a');a.href=urls[index];a.download=files[index].name;dialog.append(a);a.click();a.remove();
                    const next=(index+1)%files.length;button.dataset.index=String(next);
                    if(files.length>1)button.textContent='ดาวน์โหลดไฟล์ '+(next+1)+'/'+files.length;
                };
                dialog.insertBefore(button,cancel);
            }
        };
        let supported=false;
        try{supported=typeof navigator.share==='function'&&typeof navigator.canShare==='function'&&navigator.canShare({files});}catch{}
        primary.onclick=()=>{
            if(sharing)return;
            sharing=true;primary.disabled=true;cancel.disabled=true;
            // Invoke synchronously before any await so Safari retains user activation.
            try{
                navigator.share({files}).then(()=>finish(true),error=>{
                    sharing=false;primary.disabled=false;cancel.disabled=false;
                    if(error?.name==='AbortError'){note.textContent='ยกเลิกการแชร์แล้ว สามารถลองอีกครั้งได้';return;}
                    log('Photo share unavailable: '+String(error),'warn');fallback();
                });
            }catch{sharing=false;primary.disabled=false;cancel.disabled=false;fallback();}
        };
        cancel.onclick=()=>{if(!sharing)finish(false);};
        dialog.addEventListener('cancel',e=>{e.preventDefault();if(!sharing)finish(false);});
        dialog.append(heading,note,list,primary,cancel);
        document.body.append(dialog);
        if(!supported)fallback();
        if(typeof dialog.showModal==='function')dialog.showModal();
        else{dialog.setAttribute('open','');dialog.classList.add('web-photo-save-fallback');}
    });
}
