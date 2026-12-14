import { TestBed } from '@angular/core/testing';
import { MaterialsStore } from '../../core/materials.store';
import { BUILT_IN } from '../../core/api/built-in-materials';
import { EditorStore } from '../editor.store';
import { addFurniture } from '../room-model/furniture';
import { FurniturePanelComponent } from './furniture-panel.component';

it('keeps the original box, requires a source and clears the measurement on type change', () => {
  TestBed.inject(MaterialsStore).useLibrary();
  const store = TestBed.inject(EditorStore);
  const { doc, id } = addFurniture(store.room(), { x: 2, z: 2 }, BUILT_IN.plaster);
  store.reset(doc);
  const f = TestBed.createComponent(FurniturePanelComponent);
  f.componentRef.setInput('id', id);
  f.detectChanges();
  const root = f.nativeElement as HTMLElement;
  const select = root.querySelector('select')!;
  const choose = (type: string) => {
    select.value = type;
    select.dispatchEvent(new Event('change'));
    f.detectChanges();
  };
  choose('sofa');
  const [source, areas] = Array.from(root.querySelectorAll('input')).slice(1);
  const save = Array.from(root.querySelectorAll('button')).find(
    (b) => b.textContent.trim() === 'Use measurement',
  )!;
  areas.value = '1 2 3 4 5 6';
  save.click();
  f.detectChanges();
  expect(root.querySelector('[role=alert]')).toBeTruthy();
  source.value = 'test';
  save.click();
  f.detectChanges();
  expect(store.room().furniture[0].rating?.absorptionArea).toEqual([1, 2, 3, 4, 5, 6]);
  choose('armchair');
  expect(store.room().furniture[0].rating).toBeUndefined();
  expect(store.room().furniture[0].materialId).toBe(BUILT_IN.plaster);
});
