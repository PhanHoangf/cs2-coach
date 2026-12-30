import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { generate } from 'lean-qr';
import { ApiService } from '../../../core/api.service';
import { ConnectStatus } from '../../../core/types';

const POLL_MS = 2000;

const isOpen = (flow: ConnectStatus | null) =>
  flow?.state === 'waiting' || flow?.state === 'scanned';

/** Connects the Steam account that fetches demos, with a QR code approved in the Steam app. */
@Component({
  selector: 'app-valve-connect',
  imports: [FormsModule],
  templateUrl: './valve-connect.component.html',
  host: { class: 'mt-3 grid justify-items-start gap-2.5' },
})
export class ValveConnectComponent implements OnDestroy {
  private api = inject(ApiService);
  private canvas = viewChild<ElementRef<HTMLCanvasElement>>('qr');
  private timer?: ReturnType<typeof setInterval>;
  private destroyed = false;

  readonly connected = output<void>();

  protected ack = signal(false);
  protected flow = signal<ConnectStatus | null>(null);
  protected error = signal('');
  /** True while a login is being started or cancelled. */
  protected busy = signal(false);
  private qrUrl = computed(() => this.flow()?.qrUrl);

  constructor() {
    effect(() => {
      const url = this.qrUrl();
      const canvas = this.canvas()?.nativeElement;
      // A white background, because phones can't read a code on the dark page.
      if (url && canvas) generate(url).toCanvas(canvas, { on: [0, 0, 0], off: [255, 255, 255] });
    });
  }

  ngOnDestroy() {
    this.destroyed = true;
    clearInterval(this.timer);
    const flow = this.flow();
    if (flow && isOpen(flow)) this.abandon(flow);
  }

  protected async connect() {
    if (this.busy() || !this.ack()) return;
    this.busy.set(true);
    this.error.set('');
    this.flow.set(null);
    try {
      const flow = await this.api.startConnect();
      // The user left the page before the answer came.
      if (this.destroyed) this.abandon(flow);
      else this.show(flow);
    } catch (e) {
      this.error.set(errorMessage(e, 'Could not start the login, try again'));
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancel() {
    const flow = this.flow();
    if (!flow || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      const result = await this.api.cancelConnect(flow.flowId);
      if (this.isCurrent(flow)) this.show(result);
    } catch (e) {
      if (this.isCurrent(flow)) this.handleLost(e, 'Could not cancel the login, try again');
    } finally {
      this.busy.set(false);
    }
  }

  private async poll(flow: ConnectStatus) {
    try {
      const result = await this.api.connectStatus(flow.flowId);
      if (this.isCurrent(flow)) this.show(result);
    } catch (e) {
      // Other errors may be over by the next poll.
      if (this.isCurrent(flow)) this.handleLost(e, '');
    }
  }

  private show(flow: ConnectStatus) {
    this.flow.set(flow);
    clearInterval(this.timer);
    if (isOpen(flow)) this.timer = setInterval(() => this.poll(flow), POLL_MS);
    if (flow.state === 'approved') this.connected.emit();
  }

  /** The backend forgets a login when it restarts. */
  private handleLost(e: unknown, otherwise: string) {
    if (!(e instanceof HttpErrorResponse) || e.status !== 404) {
      this.error.set(otherwise);
      return;
    }
    clearInterval(this.timer);
    this.flow.set(null);
    this.error.set('The login was interrupted, try again');
  }

  /** False for late answers: the login ended, another one replaced it, or the user left the page. */
  private isCurrent(flow: ConnectStatus) {
    const current = this.flow();
    return !this.destroyed && current?.flowId === flow.flowId && isOpen(current);
  }

  private abandon(flow: ConnectStatus) {
    this.api.cancelConnect(flow.flowId).catch(() => {});
  }
}

function errorMessage(e: unknown, fallback: string): string {
  const message = e instanceof HttpErrorResponse ? e.error?.message : null;
  return typeof message === 'string' ? message : fallback;
}
