#import "WanpetChatStream.h"
#import <CommonCrypto/CommonDigest.h>
#import <TargetConditionals.h>

@implementation WPChatTimingLog {
  NSURL *_url;
  void (^_log)(NSString *);
}
- (instancetype)initWithURL:(NSURL *)url emit:(void (^)(NSString *))emit { if((self=[super init])){_url=url;_log=[emit copy];}return self; }
- (void)record:(NSDictionary *)metadata completion:(void (^)(NSError *))completion {
  static NSSet *stages,*numeric,*keys;static dispatch_queue_t writer;static dispatch_once_t once;
  dispatch_once(&once,^{
    stages=[NSSet setWithArray:@[@"native_start",@"first_receive",@"first_emit",@"native_end",@"post_accepted",@"subscribe",@"native_delivery",@"state",@"ui_commit"]];
    numeric=[NSSet setWithArray:@[@"timestampMs",@"elapsedMs",@"chars",@"cursor",@"attempt",@"bytes",@"bridgeMs"]];
    keys=[numeric setByAddingObjectsFromSet:[NSSet setWithArray:@[@"stage",@"trace"]]];
    writer=dispatch_queue_create("com.wanpet.chat-timing",DISPATCH_QUEUE_SERIAL);
  });
  BOOL valid=[metadata isKindOfClass:NSDictionary.class]&&[metadata[@"stage"] isKindOfClass:NSString.class]&&[stages containsObject:metadata[@"stage"]]&&metadata[@"timestampMs"]!=nil;
  NSMutableDictionary *clean=[NSMutableDictionary new];
  if(valid)for(id key in metadata){
    id value=metadata[key];
    if(![keys containsObject:key]){valid=NO;break;}
    if([key isEqual:@"stage"]){clean[key]=[value copy];}
    else if([key isEqual:@"trace"]){
      NSCharacterSet *hex=[NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdef"];
      if(![value isKindOfClass:NSString.class]||[value length]!=12||[value rangeOfCharacterFromSet:hex.invertedSet].location!=NSNotFound){valid=NO;break;}clean[key]=[value copy];
    }else{
      if(![value isKindOfClass:NSNumber.class]||CFGetTypeID((__bridge CFTypeRef)value)==CFBooleanGetTypeID()||!isfinite([value doubleValue])||[value doubleValue]<0){valid=NO;break;}clean[key]=@([value doubleValue]);
    }
  }
  NSData *json=valid?[NSJSONSerialization dataWithJSONObject:clean options:NSJSONWritingSortedKeys error:nil]:nil;
  if(!json||json.length+1>256*1024){if(completion)completion([NSError errorWithDomain:@"WanpetChatTiming" code:1 userInfo:nil]);return;}
  NSMutableData *line=[json mutableCopy];[line appendBytes:"\n" length:1];
  dispatch_async(writer,^{
    self->_log([[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding]);
    NSFileManager *manager=NSFileManager.defaultManager;NSError *error=nil;
    [manager createDirectoryAtURL:[self->_url URLByDeletingLastPathComponent] withIntermediateDirectories:YES attributes:nil error:&error];
    if(!error&&![manager fileExistsAtPath:self->_url.path]){
      NSDictionary *attributes=@{};
#if TARGET_OS_IPHONE
      attributes=@{NSFileProtectionKey:NSFileProtectionCompleteUntilFirstUserAuthentication};
#endif
      if(![manager createFileAtPath:self->_url.path contents:nil attributes:attributes])error=[NSError errorWithDomain:@"WanpetChatTiming" code:2 userInfo:nil];
    }
    NSFileHandle *file=error?nil:[NSFileHandle fileHandleForWritingToURL:self->_url error:&error];
    unsigned long long offset=0;
    if(file&&[file seekToEndReturningOffset:&offset error:&error]){
      if(offset+line.length>256*1024){if([file truncateAtOffset:0 error:&error])[file seekToOffset:0 error:&error];}
      if(!error)[file writeData:line error:&error];
    }
    [file closeAndReturnError:nil];if(completion)completion(error);
  });
}
@end

NSString *WPChatStreamTrace(NSString *turnId) {
  NSData *data=[turnId dataUsingEncoding:NSUTF8StringEncoding];unsigned char hash[CC_SHA256_DIGEST_LENGTH];CC_SHA256(data.bytes,(CC_LONG)data.length,hash);
  NSMutableString *trace=[NSMutableString new];for(NSUInteger i=0;i<6;i++)[trace appendFormat:@"%02x",hash[i]];return trace;
}

@implementation WPSSELines {
  NSMutableData *_pending;
  BOOL _skipLF;
}
- (instancetype)init { if((self=[super init]))_pending=[NSMutableData new];return self; }
- (BOOL)feed:(NSData *)data line:(void (^)(NSString *))line error:(NSError **)error {
  const unsigned char *bytes=(const unsigned char *)data.bytes;
  for(NSUInteger i=0;i<data.length;i++){
    unsigned char byte=bytes[i];
    if(_skipLF){_skipLF=NO;if(byte==10)continue;}
    if(byte==10||byte==13){
      NSString *text=CFBridgingRelease(CFStringCreateWithBytes(kCFAllocatorDefault,(const UInt8 *)_pending.bytes,_pending.length,kCFStringEncodingUTF8,false));
      if(!text){if(error)*error=[NSError errorWithDomain:@"WanpetChatStream" code:1 userInfo:nil];return NO;}
      // Foundation consumes a leading BOM; only the shared SSE parser may strip it.
      const unsigned char bom[]={239,187,191};
      if(_pending.length>=3&&memcmp(_pending.bytes,bom,3)==0)text=[@"\uFEFF" stringByAppendingString:text];
      [_pending setLength:0];_skipLF=byte==13;line(text);
    }else{
      if(_pending.length==128*1024){if(error)*error=[NSError errorWithDomain:@"WanpetChatStream" code:1 userInfo:nil];return NO;}
      [_pending appendBytes:&byte length:1];
    }
  }
  return YES;
}
@end

@implementation WPChatStream {
  NSString *_connectionId;
  NSString *_trace;
  NSURLRequest *_request;
  NSURLSessionConfiguration *_configuration;
  NSOperationQueue *_queue;
  NSURLSession *_session;
  NSURLSessionDataTask *_task;
  WPSSELines *_lines;
  dispatch_source_t _deadline;
  NSTimeInterval _headerTimeout;
  NSTimeInterval _idleTimeout;
  BOOL _opened;
  BOOL _finished;
  NSUInteger _seq;
  NSTimeInterval _startedAt;
  NSTimeInterval _receivedAtMs;
  NSUInteger _receivedBytes;
  BOOL _firstReceived;
  BOOL _firstEmitted;
  void (^_diagnostic)(NSDictionary *);
  void (^_emit)(NSDictionary *);
  void (^_complete)(void);
}
- (instancetype)initWithId:(NSString *)connectionId trace:(NSString *)trace request:(NSURLRequest *)request configuration:(NSURLSessionConfiguration *)configuration queue:(NSOperationQueue *)queue headerTimeout:(NSTimeInterval)headerTimeout idleTimeout:(NSTimeInterval)idleTimeout diagnostic:(void (^)(NSDictionary *))diagnostic emit:(void (^)(NSDictionary *))emit complete:(void (^)(void))complete {
  if((self=[super init])){_connectionId=[connectionId copy];_trace=[trace copy];_request=request;_configuration=configuration;_queue=queue;_headerTimeout=headerTimeout;_idleTimeout=idleTimeout;_diagnostic=[diagnostic copy];_emit=[emit copy];_complete=[complete copy];_lines=[WPSSELines new];}
  return self;
}
- (void)trace:(NSString *)stage timestamp:(NSTimeInterval)timestampMs {
  if(_diagnostic)_diagnostic(@{@"stage":stage,@"trace":_trace,@"timestampMs":@(timestampMs),@"bytes":@(_receivedBytes),@"elapsedMs":@(([NSProcessInfo processInfo].systemUptime-_startedAt)*1000)});
}
- (void)send:(NSDictionary *)event {
  NSMutableDictionary *value=[event mutableCopy];value[@"connectionId"]=_connectionId;value[@"seq"]=@(++_seq);value[@"trace"]=_trace;
  if([event[@"type"] isEqual:@"lines"]){value[@"receivedAtMs"]=@(_receivedAtMs);if(!_firstEmitted){_firstEmitted=YES;[self trace:@"first_emit" timestamp:NSDate.date.timeIntervalSince1970*1000];}}
  if(_emit)_emit(value);
}
- (void)finish:(NSDictionary *)event {
  if(_finished)return;_finished=YES;
  if(_deadline){dispatch_source_cancel(_deadline);_deadline=nil;}
  [_task cancel];[_session invalidateAndCancel];_task=nil;_session=nil;
  [self trace:@"native_end" timestamp:NSDate.date.timeIntervalSince1970*1000];_diagnostic=nil;
  [self send:event];_emit=nil;
  void (^complete)(void)=_complete;_complete=nil;if(complete)complete();
}
- (void)armDeadline:(NSTimeInterval)seconds {
  dispatch_source_set_timer(_deadline,dispatch_time(DISPATCH_TIME_NOW,(int64_t)(seconds*NSEC_PER_SEC)),DISPATCH_TIME_FOREVER,10*NSEC_PER_MSEC);
}
- (void)start {
  if(_finished||_session)return;
  _startedAt=[NSProcessInfo processInfo].systemUptime;[self trace:@"native_start" timestamp:NSDate.date.timeIntervalSince1970*1000];
  _deadline=dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,0,0,_queue.underlyingQueue);
  __weak WPChatStream *weakSelf=self;
  dispatch_source_set_event_handler(_deadline,^{WPChatStream *s=weakSelf;if(s)[s finish:@{@"type":@"error",@"code":s->_opened?@"SSE_IDLE_TIMEOUT":@"SSE_HEADER_TIMEOUT"}];});
  [self armDeadline:_headerTimeout];dispatch_resume(_deadline);
  _session=[NSURLSession sessionWithConfiguration:_configuration delegate:self delegateQueue:_queue];
  NSMutableURLRequest *request=[_request mutableCopy];
  [request setValue:@"2" forHTTPHeaderField:@"X-Wanpet-Chat-Faces"];
  _task=[_session dataTaskWithRequest:request];_request=nil;[_task resume];
}
- (void)close:(NSString *)reason { [self finish:@{@"type":@"closed",@"reason":reason}]; }
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task willPerformHTTPRedirection:(NSHTTPURLResponse *)response newRequest:(NSURLRequest *)request completionHandler:(void (^)(NSURLRequest * _Nullable))completionHandler { completionHandler(nil); }
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
  if(_finished){completionHandler(NSURLSessionResponseCancel);return;}
  NSInteger status=[response isKindOfClass:NSHTTPURLResponse.class]?((NSHTTPURLResponse *)response).statusCode:0;
  if(status!=200||![response.MIMEType.lowercaseString isEqualToString:@"text/event-stream"]){
    NSString *code=status==401?@"UNAUTHENTICATED":status==403?@"FORBIDDEN":status==404?@"CHAT_NOT_FOUND":status==429?@"RATE_LIMITED":status>=500?@"SERVER_ERROR":@"SSE_PROTOCOL_ERROR";
    NSMutableDictionary *event=[@{@"type":@"error",@"code":code,@"status":@(status)} mutableCopy];
    NSString *retry=[(NSHTTPURLResponse *)response valueForHTTPHeaderField:@"Retry-After"];
    if(retry.length&&retry.length<=6&&[retry rangeOfCharacterFromSet:[NSCharacterSet characterSetWithCharactersInString:@"0123456789"].invertedSet].location==NSNotFound)event[@"retryAfterMs"]=@(MAX(1000,MIN(30000,retry.integerValue*1000)));
    completionHandler(NSURLSessionResponseCancel);[self finish:event];return;
  }
  _opened=YES;[self armDeadline:_idleTimeout];[self send:@{@"type":@"open"}];completionHandler(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
  if(_finished)return;_receivedAtMs=NSDate.date.timeIntervalSince1970*1000;[self armDeadline:_idleTimeout];_receivedBytes+=data.length;
  if(data.length&&!_firstReceived){_firstReceived=YES;[self trace:@"first_receive" timestamp:_receivedAtMs];}
  NSMutableArray *batch=[NSMutableArray new];
  BOOL valid=[_lines feed:data line:^(NSString *line){
    [batch addObject:line];
    if(batch.count==32){[self send:@{@"type":@"lines",@"lines":[batch copy]}];[batch removeAllObjects];}
  } error:nil];
  if(batch.count)[self send:@{@"type":@"lines",@"lines":batch}];
  if(!valid)[self finish:@{@"type":@"error",@"code":@"SSE_PROTOCOL_ERROR"}];
}
- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  if(_finished)return;
  if(error)[self finish:@{@"type":@"error",@"code":error.code==NSURLErrorTimedOut?(_opened?@"SSE_IDLE_TIMEOUT":@"SSE_HEADER_TIMEOUT"):@"NETWORK"}];
  else [self finish:@{@"type":@"closed",@"reason":@"eof"}];
}
@end
