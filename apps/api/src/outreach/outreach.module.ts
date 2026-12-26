import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OutreachController } from './outreach.controller';
import { OutreachDispatcherService } from './outreach-dispatcher.service';

@Module({
  imports: [AuthModule],
  controllers: [OutreachController],
  providers: [OutreachDispatcherService],
  exports: [OutreachDispatcherService],
})
export class OutreachModule {}
