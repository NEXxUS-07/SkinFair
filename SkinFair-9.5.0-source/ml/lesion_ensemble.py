"""Research only. The Colab notebook embeds prepare(), Photos and save() from kaggle_train."""
import gc
import itertools
import math
from sklearn.metrics import confusion_matrix

if __name__ != '__main__':
    from .kaggle_train import (CLASSES, DEVICE, Photos, save, np, torch, timm, DataLoader,
                               json, hashlib, f1_score, balanced_accuracy_score)

MODELS = {
    'dino': 'vit_small_patch14_dinov2.lvd142m',
    'effv2': 'tf_efficientnetv2_s.in21k_ft_in1k',
    'convnext': 'convnext_tiny.fb_in22k_ft_in1k',
    'prior': 'efficientnet_b0.ra_in1k',
}
MEL = CLASSES.index('mel')
TARGET = .90
EPOCHS = 8


def build(key, pretrained):
    options = {'img_size': 224} if key == 'dino' else {}
    return timm.create_model(MODELS[key], pretrained=pretrained, num_classes=7,
                             drop_rate=.2, **options).to(DEVICE)


def batches(df, part, model, smoke):
    ds = Photos(df[df.split == part], part == 'train')
    norm = ds.transform.transforms[-1]
    norm.mean, norm.std = model.pretrained_cfg['mean'], model.pretrained_cfg['std']
    return DataLoader(ds, batch_size=7 if smoke else 16, shuffle=part == 'train',
                      num_workers=0 if smoke else 2, pin_memory=DEVICE == 'cuda')


@torch.inference_mode()
def probabilities(model, loader):
    model.eval()
    chunks = []
    for x, _ in loader:
        x = x.to(DEVICE)
        with torch.autocast('cuda', enabled=DEVICE == 'cuda'):
            p = torch.stack([model(view).float().softmax(1) for view in
                             (x, x.flip(-1), x.flip(-2), x.flip((-1, -2)))]).mean(0)
        if not torch.isfinite(p).all():
            raise ValueError('Invalid model output')
        chunks.append(p.cpu().numpy())
    return np.concatenate(chunks)


def scores(y, p, threshold=None):
    pred = p.argmax(1)
    if threshold is not None:
        pred[p[:, MEL] >= threshold] = MEL
    cm = confusion_matrix(y, pred, labels=range(7))
    tp = int(cm[MEL, MEL])
    hits = int(cm[:, MEL].sum())
    positives = int(cm[MEL].sum())
    return dict(accuracy=float((pred == y).mean()),
                balanced_accuracy=float(balanced_accuracy_score(y, pred)),
                macro_f1=float(f1_score(y, pred, average='macro', zero_division=0)),
                mel_recall=tp / positives, mel_precision=tp / max(1, hits),
                mel_missed=positives - tp, mel_false_positives=hits - tp,
                recall_by_class=dict(zip(CLASSES, (cm.diagonal()/cm.sum(1)).tolist())),
                confusion_matrix=cm.tolist())


def fit(key, df, out, signature, smoke):
    dest = out / (key + '.pth')
    resume = out / (key + '-resume.pt')
    torch.manual_seed(42)
    model = build(key, not (dest.exists() or resume.exists() or smoke))
    valid = batches(df, 'val', model, smoke)
    if dest.exists():
        best = torch.load(dest, weights_only=True, map_location='cpu')
        if best['signature'] != signature or best['backbone'] != MODELS[key]:
            raise ValueError('Incompatible checkpoint. Use a fresh output folder.')
    else:
        loader = batches(df, 'train', model, smoke)
        weights = np.bincount(df[df.split == 'train'].y, minlength=7) ** -.5
        loss_fn = torch.nn.CrossEntropyLoss(weight=torch.tensor(weights, device=DEVICE, dtype=torch.float32))
        optimizer = torch.optim.AdamW(model.parameters(), weight_decay=.02)
        scaler = torch.amp.GradScaler('cuda', enabled=DEVICE == 'cuda')
        best, start = None, 0
        if resume.exists():
            state = torch.load(resume, weights_only=True, map_location='cpu')
            best, start = state['best'], state['epoch']
            if best['signature'] != signature or best['backbone'] != MODELS[key]:
                raise ValueError('Incompatible resume file')
            model.load_state_dict(state['current'])
            optimizer.load_state_dict(state['optimizer'])
            scaler.load_state_dict(state['scaler'])
            del state
        for epoch in range(start, 2 if smoke else EPOCHS):
            if best and epoch - best['epoch'] >= 3:
                break
            torch.manual_seed(42 + epoch)
            model.requires_grad_(epoch > 0).train(epoch > 0)
            model.get_classifier().requires_grad_(True).train()
            peak = 1e-5 if key == 'dino' else 7e-5
            optimizer.param_groups[0]['lr'] = .001 if not epoch else peak * (
                .55 + .45 * math.cos(math.pi * (epoch-1)/(EPOCHS-2)))
            for x, y in loader:
                optimizer.zero_grad(set_to_none=True)
                with torch.autocast('cuda', enabled=DEVICE == 'cuda'):
                    loss = loss_fn(model(x.to(DEVICE)), y.to(DEVICE))
                if not torch.isfinite(loss):
                    raise ValueError('Invalid training loss')
                scaler.scale(loss).backward()
                scaler.step(optimizer)
                scaler.update()
            p = probabilities(model, valid)
            val = scores(df[df.split == 'val'].y.to_numpy(), p)
            print(key, epoch+1, 'validation', {k:round(v, 4) for k,v in val.items() if isinstance(v,float)}, flush=True)
            if best is None or val['balanced_accuracy'] > best['val']['balanced_accuracy']:
                best = dict(signature=signature, backbone=MODELS[key], epoch=epoch+1,
                            classes=CLASSES, img_size=224, val=val,
                            state_dict={k:v.detach().cpu().clone() for k,v in model.state_dict().items()})
            save(dict(best=best, epoch=epoch+1, current=model.state_dict(),
                      optimizer=optimizer.state_dict(), scaler=scaler.state_dict()), resume)
        save(best, dest)
    model.load_state_dict(best['state_dict'])
    return probabilities(model, valid)


def select(y, predictions):
    # Quarter-step blends include each individual model. Compare before opening test labels.
    options = []
    for parts in itertools.product(range(5), repeat=len(predictions)):
        if sum(parts) != 4:
            continue
        weights = {k:n/4 for k,n in zip(predictions,parts) if n}
        p = sum(predictions[k]*w for k,w in weights.items())
        positive = np.sort(p[y == MEL, MEL])[::-1]
        cutoff = float(positive[math.ceil(TARGET * len(positive))-1])
        metric = scores(y, p, cutoff)
        rank = (metric['balanced_accuracy'], metric['mel_precision'], metric['accuracy'], -len(weights))
        options.append((rank, weights, cutoff, metric))
    _, weights, cutoff, validation = max(options, key=lambda row: row[0])
    return dict(weights=weights, threshold=cutoff, validation=validation)


def experiment(df, out, prior=None, smoke=False):
    out.mkdir(parents=True, exist_ok=True)
    signature = hashlib.sha256(df[['image_id','lesion_id','dx','split']].to_csv(index=False).encode()).hexdigest()
    run = signature + ('-smoke' if smoke else '-research')
    done = out/'ensemble-report.json'
    if done.exists():
        report = json.loads(done.read_text())
        if report['run'] != run:
            raise ValueError('Output folder belongs to a different run')
        return report
    predictions = {}
    for key in ('dino','effv2','convnext'):
        print('Preparing', key, flush=True)
        predictions[key] = fit(key, df, out, run, smoke)
        gc.collect()
        torch.cuda.empty_cache()
    if prior and (prior/'report.json').exists() and (prior/'candidate.pth').exists():
        metadata = json.loads((prior/'report.json').read_text())
        source = prior/'candidate.pth'
        if metadata['split'] != signature or metadata['sha256'] != hashlib.sha256(source.read_bytes()).hexdigest():
            raise ValueError('Previous candidate or split mismatch')
        ck = torch.load(source, weights_only=True, map_location='cpu')
        if ck['classes'] != CLASSES or ck['backbone'] != MODELS['prior']:
            raise ValueError('Unexpected previous model')
        model = build('prior', False)
        model.load_state_dict(ck['state_dict'])
        predictions['prior'] = probabilities(model, batches(df,'val',model,smoke))
        save(ck, out/'prior.pth')
        del model, ck
    y = df[df.split == 'val'].y.to_numpy()
    plan = select(y, predictions)
    plan.update(run=run, classes=CLASSES, target_validation_recall=TARGET,
                validation_by_model={k:scores(y,p) for k,p in predictions.items()},
                backbones={k:MODELS[k] for k in predictions},
                checkpoint_sha256={k:hashlib.sha256((out/(k+'.pth')).read_bytes()).hexdigest() for k in predictions})
    (out/'selection.json').write_text(json.dumps(plan, indent=2, allow_nan=False))
    print('Locked validation selection', plan['weights'], plan['threshold'], flush=True)
    combined = 0
    for key, weight in plan['weights'].items():
        model = build(key, False)
        model.load_state_dict(torch.load(out/(key+'.pth'), map_location='cpu', weights_only=True)['state_dict'])
        combined += weight * probabilities(model, batches(df, 'test', model, smoke))
        del model
    test = df[df.split == 'test'].y.to_numpy()
    plan.update(test_argmax=scores(test, combined), test_threshold=scores(test, combined, plan['threshold']))
    tmp = done.with_suffix('.tmp')
    tmp.write_text(json.dumps(plan, indent=2, allow_nan=False))
    tmp.replace(done)
    return plan
