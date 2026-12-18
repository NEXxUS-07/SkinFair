"""SkinFair 9.8 research candidate. Run through notebooks/SkinFair-9.8.ipynb."""
import hashlib
import json
import random
from pathlib import Path

import numpy as np
import pandas as pd
import timm
import torch
from PIL import Image
from sklearn.metrics import accuracy_score, balanced_accuracy_score, f1_score, precision_recall_fscore_support
from torch.utils.data import Dataset, DataLoader
from torchvision import transforms as T

CLASSES = ['akiec', 'bcc', 'bkl', 'df', 'mel', 'nv', 'vasc']
BACKBONE = 'efficientnet_b0.ra_in1k'
DEVICE = 'cuda' if torch.cuda.is_available() else 'cpu'


def prepare(root, manifest):
    df = pd.read_csv(manifest)
    if len(df) != 10015 or not df.image_id.is_unique or df.isna().any().any():
        raise ValueError('Incomplete HAM10000 manifest')
    if df.groupby('lesion_id').split.nunique().max() != 1:
        raise ValueError('Lesion overlap')
    if set(df.split) != {'train','val','test'} or any(set(g.dx) != set(CLASSES) for _,g in df.groupby('split')):
        raise ValueError('Missing split or class')
    paths = {}
    for p in sorted(root.rglob('ISIC_*.jpg')):
        paths.setdefault(p.stem,p)
    df['path'] = df.image_id.map(paths)
    if df.path.isna().any():
        raise ValueError(f"Missing {df.path.isna().sum()} images. Attach kmader/skin-cancer-mnist-ham10000 only.")
    df['y'] = df.dx.map(dict(zip(CLASSES, range(7))))
    return df


class Photos(Dataset):
    def __init__(self, df, train):
        self.rows = list(zip(df.path,df.y))
        augment = [T.RandomResizedCrop(224,scale=(.8,1)),T.RandomHorizontalFlip(),T.RandomVerticalFlip()] if train else [T.Resize((224,224))]
        self.transform = T.Compose(augment + [T.ToTensor(),T.Normalize([.485,.456,.406],[.229,.224,.225])])

    def __len__(self):
        return len(self.rows)

    def __getitem__(self,i):
        path,y = self.rows[i]
        with Image.open(path) as im:
            return self.transform(im.convert('RGB')), y


@torch.no_grad()
def evaluate(model,loader):
    model.eval()
    ys,ps = [],[]
    for x,y in loader:
        x = x.to(DEVICE)
        views = torch.cat([x,x.flip(-1),x.flip(-2),x.flip((-2,-1))])
        p = model(views).softmax(1).reshape(4,len(y),7).mean(0)
        if not torch.isfinite(p).all():
            raise RuntimeError('Non-finite predictions')
        ps.extend(p.argmax(1).tolist())
        ys.extend(y.tolist())
    precision,recall,_,support = precision_recall_fscore_support(ys,ps,labels=range(7),average=None,zero_division=0)
    return dict(accuracy=float(accuracy_score(ys,ps)),balanced_accuracy=float(balanced_accuracy_score(ys,ps)),
                macro_f1=float(f1_score(ys,ps,average='macro')),mel_recall=float(recall[4]),
                mel_precision=float(precision[4]),support=support.tolist(),recall=recall.tolist())


def save(obj,path):
    tmp = path.with_suffix('.tmp')
    torch.save(obj,tmp)
    tmp.replace(path)


def train(df,out,epochs=6,resume=None,smoke=False):
    out.mkdir(exist_ok=True,parents=True)
    split_id = hashlib.sha256(df[['image_id','lesion_id','dx','split']].to_csv(index=False).encode()).hexdigest()
    random.seed(42)
    np.random.seed(42)
    torch.manual_seed(42)
    model = timm.create_model(BACKBONE,pretrained=not (resume or smoke),num_classes=7,drop_rate=.3).to(DEVICE)
    loaders = {s:DataLoader(Photos(df[df.split==s],s=='train'),batch_size=7 if smoke else 24,
                            shuffle=s=='train',num_workers=0 if smoke else 2) for s in ('train','val','test')}
    counts = np.bincount(df[df.split=='train'].y,minlength=7)
    loss_fn = torch.nn.CrossEntropyLoss(weight=torch.tensor(counts**-.5,dtype=torch.float,device=DEVICE))
    opt = torch.optim.AdamW(model.parameters(),lr=.001)
    history,best = [],None
    if resume:
        state = torch.load(resume,map_location='cpu',weights_only=True)
        if (state['split'],state['smoke']) != (split_id,smoke):
            raise ValueError('Checkpoint and data differ')
        model.load_state_dict(state['current'])
        opt.load_state_dict(state['optimizer'])
        history,best = state['history'],state['best']
    for epoch in range(len(history),epochs):
        torch.manual_seed(42+epoch)
        model.requires_grad_(epoch>0).train(epoch>0)
        model.get_classifier().requires_grad_(True).train()
        opt.param_groups[0]['lr'] = .001 if epoch==0 else .00008
        for x,y in loaders['train']:
            opt.zero_grad(set_to_none=True)
            loss = loss_fn(model(x.to(DEVICE)),y.to(DEVICE))
            if not torch.isfinite(loss):
                raise RuntimeError('Non-finite loss')
            loss.backward()
            opt.step()
        val = evaluate(model,loaders['val'])
        history.append(val)
        print(epoch+1,val,flush=True)
        if best is None or val['balanced_accuracy'] > best['val']['balanced_accuracy']:
            best = dict(state_dict={k:v.detach().cpu().clone() for k,v in model.state_dict().items()},
                        backbone=BACKBONE,img_size=224,classes=CLASSES,epoch=epoch+1,val=val)
        save(dict(split=split_id,smoke=smoke,current=model.state_dict(),optimizer=opt.state_dict(),
                  history=history,best=best),out/'resume.pt')
    model.load_state_dict(best['state_dict'])
    save(best,out/'candidate.pth')
    report = dict(schema='skinfair-9.8-smoke' if smoke else 'skinfair-9.8',split=split_id,
                  selected=best['epoch'],history=history,test=evaluate(model,loaders['test']),
                  sha256=hashlib.sha256((out/'candidate.pth').read_bytes()).hexdigest())
    (out/'report.json').write_text(json.dumps(report,indent=2,allow_nan=False))
    return report
