import {
  Component,
  computed,
  signal,
  inject,
  afterNextRender,
  viewChild,
  ElementRef,
  effect,
  DestroyRef,
  ChangeDetectionStrategy,
  NgZone,
} from '@angular/core';
import {
  BufferGeometry,
  CylinderGeometry,
  Group,
  Line,
  LineDashedMaterial,
  Mesh,
  MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { MaterialsStore } from '../core/materials.store';
import { SceneManager } from '../scene/engine/scene-manager';
import { loudspeaker } from '../scene/engine/interior';
import { listening, listeningRoom } from './listening';

@Component({
  selector: 'app-listening',
  templateUrl: './listening.component.html',
  styleUrl: './listening.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListeningComponent {
  protected readonly layout = signal(1);
  protected readonly seat = signal(0);
  protected readonly speaker = signal(0);
  protected readonly layouts = ['Empty', 'Room divider', 'Along wall'];
  protected readonly bands = [125, 250, 500, 1000, 2000, 4000];
  protected readonly result = computed(() => this.channel(this.layout()));
  protected readonly change = computed(() => this.result().bands[3] - this.channel(1).bands[3]);
  protected channel(i: number) {
    return listening.results[i].channels[this.speaker()][this.seat()];
  }
  protected db(n: number) {
    return (n > 0 ? '+' : '') + n.toFixed(1) + ' dB';
  }
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly manager = new SceneManager();
  private readonly materials = inject(MaterialsStore);
  private readonly rooms = listening.results.map((_, i) => listeningRoom(i));
  private readonly markers = new Group();

  constructor() {
    const zone = inject(NgZone);
    const m = this.manager;
    m.objectsLayer.group.visible = false;
    m.scene.add(this.markers);
    afterNextRender(() =>
      zone.runOutsideAngular(() => {
        m.attach(this.canvas().nativeElement, null, true);
        // Look past the divider so the left loudspeaker stays visible.
        if (m.controls) {
          m.camera.position.x = 2 * m.controls.target.x - m.camera.position.x;
          m.controls.update();
        }
      }),
    );
    inject(DestroyRef).onDestroy(() => {
      this.clearMarkers();
      m.detach();
    });
    effect(() => {
      this.clearMarkers();
      const receiver = listening.seats[this.seat()];
      const source = listening.speakers[this.speaker()];
      listening.speakers.forEach((s, i) => {
        const cabinet = loudspeaker(i === this.speaker());
        cabinet.position.set(s.x, 0, s.z - 0.21);
        this.markers.add(cabinet);
      });
      const green = new MeshStandardMaterial({ color: 0x167568 });
      const circle = new Mesh(new CylinderGeometry(0.28, 0.28, 0.02, 48), green);
      circle.position.set(receiver.x, 0.015, receiver.z);
      const stem = new Mesh(new CylinderGeometry(0.014, 0.014, receiver.y, 12), green);
      stem.position.set(receiver.x, receiver.y / 2, receiver.z);
      const point = new Mesh(new SphereGeometry(0.095, 24, 16), green);
      point.position.copy(receiver);
      const path = new Line(
        new BufferGeometry().setFromPoints([new Vector3().copy(source), point.position]),
        new LineDashedMaterial({
          color: this.result().direct ? 0x006d58 : 0xb34b23,
          dashSize: 0.1,
          gapSize: 0.055,
        }),
      );
      path.computeLineDistances();
      this.markers.add(circle, stem, point, path);
      m.setEditorView({
        room: this.rooms[this.layout()],
        materials: this.materials.materials(),
        materialColour: (id) => this.materials.colour(id),
        selection: null,
        issueIds: new Set(),
        mode: 'edit',
        readOnly: true,
        showCeiling: false,
      });
    });
  }

  private clearMarkers() {
    this.markers.traverse((o) => {
      if (o instanceof Mesh || o instanceof Line) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    this.markers.clear();
  }
}
