import { Body, Controller, Delete, Get, Param, Post, Put, Res } from '@nestjs/common';
import { Response } from 'express';
import { ConnectDto } from './dto/connect.dto';
import { SaveValveConfigDto } from './dto/save-valve-config.dto';
import { QrLoginService } from '../gc/qr-login.service';
import { ValveService } from './valve.service';

@Controller('valve')
export class ValveController {
  constructor(private readonly valve: ValveService, private readonly qr: QrLoginService) {}

  @Get('status')
  async status() {
    return this.valve.status();
  }

  @Put('config')
  saveConfig(@Body() body: SaveValveConfigDto) {
    return this.valve.saveConfig(body.authCode, body.shareCode);
  }

  /** 202 when this call started the check, 200 when one was already running. */
  @Post('check')
  async check(@Res({ passthrough: true }) res: Response) {
    const { started, status } = await this.valve.startCheck();
    res.status(started ? 202 : 200);
    return status;
  }

  @Post('matches/:shareCode/download')
  async download(@Param('shareCode') shareCode: string) {
    return this.valve.requestDownload(shareCode);
  }

  @Post('connect')
  connect(@Body() body: ConnectDto) {
    return this.qr.start(body.acknowledgedRisks === true);
  }

  @Get('connect/:flowId')
  connectStatus(@Param('flowId') flowId: string) {
    return this.qr.get(flowId);
  }

  @Delete('connect/:flowId')
  cancelConnect(@Param('flowId') flowId: string) {
    return this.qr.cancel(flowId);
  }
}
