import UIKit
import WebKit
import Capacitor

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Override point for customization after application launch.
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}

import Photos
import CoreLocation
import MapKit
import AVFoundation
import Vision
import CoreImage
import ImageIO

class TimestampBridgeController: CAPBridgeViewController {
    private var wasBackgrounded=false
    @objc private func didEnterBackground(){
        wasBackgrounded=true
        UIApplication.shared.isIdleTimerDisabled=false
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('native-app-pause'));",completionHandler:nil)
    }
    @objc private func didBecomeActive(){
        guard wasBackgrounded else{return}
        wasBackgrounded=false
        // A suspended WKWebView may not have processed the earlier pause.
        webView?.evaluateJavaScript("window.dispatchEvent(new Event('native-app-pause'));window.dispatchEvent(new Event('native-app-resume'));",completionHandler:nil)
    }
    deinit{NotificationCenter.default.removeObserver(self)}
    override func viewDidLoad() {
        super.viewDidLoad()
        guard let web=webView else{return}
        let root=UIView(frame:web.frame)
        root.backgroundColor = .black
        view=root
        web.frame=root.bounds
        web.autoresizingMask=[.flexibleWidth,.flexibleHeight]
        root.addSubview(web)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        NotificationCenter.default.addObserver(self,selector:#selector(didEnterBackground),name:UIApplication.didEnterBackgroundNotification,object:nil)
        NotificationCenter.default.addObserver(self,selector:#selector(didBecomeActive),name:UIApplication.didBecomeActiveNotification,object:nil)
    }
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(TimestampPhotoExport())
        bridge?.registerPluginInstance(TimestampGeocoder())
        bridge?.registerPluginInstance(TimestampMapPicker())
        bridge?.registerPluginInstance(TimestampFeedback())
        bridge?.registerPluginInstance(TimestampCamera())
        bridge?.registerPluginInstance(TimestampCameraInventory())
    }
}

@objc(TimestampPhotoExport)
class TimestampPhotoExport: CAPPlugin, CAPBridgedPlugin {
    let identifier = "TimestampPhotoExport"
    let jsName = "MediaStore"
    let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name:"saveImage",returnType:CAPPluginReturnPromise)]
    @objc func saveImage(_ call: CAPPluginCall) {
        guard let raw=call.getString("data"), let data=Data(base64Encoded:raw),
              let name=call.getString("displayName"), !name.isEmpty,
              name == (name as NSString).lastPathComponent,
              !name.contains(".."), data.count > 0 else { call.reject("Invalid export");return }
        let mime=call.getString("mimeType") ?? ""
        if mime == "application/zip" {
            do {
                let folder=try FileManager.default.url(for:.documentDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
                let url=folder.appendingPathComponent(name)
                try data.write(to:url,options:.atomic)
                call.resolve(["uri":url.absoluteString])
            } catch { call.reject(error.localizedDescription) }
            return
        }
        guard ["image/jpeg","image/png"].contains(mime), UIImage(data:data) != nil else {call.reject("Invalid image");return}
        PHPhotoLibrary.requestAuthorization(for:.addOnly) { status in
            guard status == .authorized || status == .limited else {call.reject("Photos permission denied");return}
            var assetID: String?
            PHPhotoLibrary.shared().performChanges({
                let request=PHAssetCreationRequest.forAsset()
                let options=PHAssetResourceCreationOptions()
                options.originalFilename=name
                request.addResource(with:.photo,data:data,options:options)
                assetID=request.placeholderForCreatedAsset?.localIdentifier
            },completionHandler:{ ok,error in
                if ok,let id=assetID {call.resolve(["uri":id])}
                else {call.reject(error?.localizedDescription ?? "Photos save failed")}
            })
        }
    }
}

private func locationResult(_ placemark: CLPlacemark, coordinate: CLLocationCoordinate2D, name: String? = nil) -> [String:Any] {
    let parts=[name ?? placemark.name,placemark.thoroughfare,placemark.subLocality,placemark.locality,placemark.subAdministrativeArea,placemark.administrativeArea,placemark.postalCode,placemark.country].compactMap{$0}.filter{!$0.isEmpty}
    var seen=Set<String>()
    let display=parts.filter{seen.insert($0).inserted}.joined(separator:", ")
    var details=[String:Any]()
    details["subdistrict"]=placemark.subLocality as Any? ?? NSNull()
    details["district"]=(placemark.subAdministrativeArea ?? placemark.locality) as Any? ?? NSNull()
    details["province"]=placemark.administrativeArea as Any? ?? NSNull()
    return ["lat":coordinate.latitude,"lng":coordinate.longitude,"displayName":display,"title":name ?? placemark.name ?? display,"details":details]
}

@objc(TimestampGeocoder)
class TimestampGeocoder: CAPPlugin, CAPBridgedPlugin {
    let identifier="TimestampGeocoder"
    let jsName="NativeGeocoder"
    let pluginMethods:[CAPPluginMethod]=["reverseGeocode","forwardGeocode"].map{CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise)}
    @objc func reverseGeocode(_ call:CAPPluginCall){
        guard let lat=call.getDouble("latitude"),let lng=call.getDouble("longitude"),CLLocationCoordinate2DIsValid(CLLocationCoordinate2D(latitude:lat,longitude:lng)) else {call.reject("Invalid coordinates");return}
        let geocoder=CLGeocoder()
        geocoder.reverseGeocodeLocation(CLLocation(latitude:lat,longitude:lng),preferredLocale:Locale(identifier:"th_TH")) { placemarks,error in
            _=geocoder
            if let p=placemarks?.first {var result=locationResult(p,coordinate:CLLocationCoordinate2D(latitude:lat,longitude:lng));result["found"]=true;call.resolve(result)}
            else if let e=error {call.reject(e.localizedDescription)}
            else {call.resolve(["found":false])}
        }
    }
    @objc func forwardGeocode(_ call:CAPPluginCall){
        guard let query=call.getString("query"),!query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else {call.reject("Empty query");return}
        let request=MKLocalSearch.Request();request.naturalLanguageQuery=query
        let search=MKLocalSearch(request:request)
        search.start { response,error in
            _=search
            if let response=response {let limit=max(1,min(8,call.getInt("limit") ?? 5));call.resolve(["results":response.mapItems.prefix(limit).map{locationResult($0.placemark,coordinate:$0.placemark.coordinate,name:$0.name)}])}
            else {call.reject(error?.localizedDescription ?? "No results")}
        }
    }
}

@objc(TimestampFeedback)
class TimestampFeedback: CAPPlugin,CAPBridgedPlugin {
    let identifier="TimestampFeedback"
    let jsName="DeviceFeedback"
    let pluginMethods:[CAPPluginMethod]=["vibrate","setCameraKeepScreenOn","setShutterEnabled"].map{CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise)}
    @objc func vibrate(_ call:CAPPluginCall){DispatchQueue.main.async{UIImpactFeedbackGenerator(style:.light).impactOccurred();call.resolve()}}
    @objc func setCameraKeepScreenOn(_ call:CAPPluginCall){DispatchQueue.main.async{UIApplication.shared.isIdleTimerDisabled=call.getBool("enabled") ?? false;call.resolve()}}
    @objc func setShutterEnabled(_ call:CAPPluginCall){call.resolve()}
}

@objc(TimestampMapPicker)
class TimestampMapPicker:CAPPlugin,CAPBridgedPlugin {
    let identifier="TimestampMapPicker"
    let jsName="IOSMapPicker"
    let pluginMethods:[CAPPluginMethod]=[CAPPluginMethod(name:"pick",returnType:CAPPluginReturnPromise)]
    @objc func pick(_ call:CAPPluginCall){
        DispatchQueue.main.async {
            guard let host=self.bridge?.viewController,host.presentedViewController==nil else{call.reject("Map unavailable");return}
            let picker=TimestampMapController()
            if let lat=call.getDouble("lat"),let lng=call.getDouble("lng"),CLLocationCoordinate2DIsValid(CLLocationCoordinate2D(latitude:lat,longitude:lng)){picker.selected=CLLocationCoordinate2D(latitude:lat,longitude:lng)}
            picker.completion={ coordinate in
                if let c=coordinate {call.resolve(["lat":c.latitude,"lng":c.longitude,"cancelled":false])}
                else {call.resolve(["cancelled":true])}
            }
            let nav=UINavigationController(rootViewController:picker);nav.modalPresentationStyle = .fullScreen
            host.present(nav,animated:true)
        }
    }
}
class TimestampMapController:UIViewController,CLLocationManagerDelegate,UISearchBarDelegate {
    let map=MKMapView()
    let manager=CLLocationManager()
    var selected:CLLocationCoordinate2D?
    var completion:((CLLocationCoordinate2D?)->Void)?
    var search:MKLocalSearch?
    private let pin=MKPointAnnotation()
    private var centered=false
    private var searchBar=UISearchBar()
    override func viewDidLoad(){
        super.viewDidLoad()
        title="Location"
        view.backgroundColor = .systemBackground
        navigationItem.leftBarButtonItem=UIBarButtonItem(barButtonSystemItem:.cancel,target:self,action:#selector(cancel))
        navigationItem.rightBarButtonItem=UIBarButtonItem(barButtonSystemItem:.done,target:self,action:#selector(confirm))
        navigationItem.rightBarButtonItem?.isEnabled=selected != nil
        manager.delegate=self
        manager.requestWhenInUseAuthorization()
        map.showsUserLocation=true
        map.addGestureRecognizer(UITapGestureRecognizer(target:self,action:#selector(tapMap(_:))))
        searchBar.delegate=self;searchBar.placeholder="Search place or address"
        let locate=UIButton(type:.system);locate.setTitle("My location",for:.normal);locate.addTarget(self,action:#selector(recenter),for:.touchUpInside)
        let use=UIButton(type:.system);use.setTitle("Use current location",for:.normal);use.addTarget(self,action:#selector(useCurrent),for:.touchUpInside)
        let actions=UIStackView(arrangedSubviews:[locate,use]);actions.distribution = .fillEqually;actions.axis = .horizontal
        let stack=UIStackView(arrangedSubviews:[searchBar,map,actions]);stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints=false;view.addSubview(stack)
        NSLayoutConstraint.activate([stack.topAnchor.constraint(equalTo:view.safeAreaLayoutGuide.topAnchor),stack.bottomAnchor.constraint(equalTo:view.safeAreaLayoutGuide.bottomAnchor),stack.leadingAnchor.constraint(equalTo:view.leadingAnchor),stack.trailingAnchor.constraint(equalTo:view.trailingAnchor),actions.heightAnchor.constraint(equalToConstant:50)])
        if let c=selected {select(c);center(c);centered=true}
        else {map.setRegion(MKCoordinateRegion(center:CLLocationCoordinate2D(latitude:13.7563,longitude:100.5018),latitudinalMeters:15000,longitudinalMeters:15000),animated:false)}
    }
    func locationManagerDidChangeAuthorization(_ manager:CLLocationManager){
        if manager.authorizationStatus == .authorizedWhenInUse || manager.authorizationStatus == .authorizedAlways {manager.requestLocation()}
    }
    func locationManager(_ manager:CLLocationManager,didUpdateLocations locations:[CLLocation]){
        if !centered,let c=locations.last?.coordinate {center(c);centered=true}
    }
    func locationManager(_ manager:CLLocationManager,didFailWithError error:Error){}
    func center(_ c:CLLocationCoordinate2D){map.setRegion(MKCoordinateRegion(center:c,latitudinalMeters:1200,longitudinalMeters:1200),animated:true)}
    func select(_ c:CLLocationCoordinate2D){selected=c;pin.coordinate=c;map.removeAnnotation(pin);map.addAnnotation(pin);navigationItem.rightBarButtonItem?.isEnabled=true;centered=true}
    @objc func tapMap(_ recognizer:UITapGestureRecognizer){searchBar.resignFirstResponder();select(map.convert(recognizer.location(in:map),toCoordinateFrom:map))}
    @objc func recenter(){if let c=map.userLocation.location?.coordinate {center(c)}else{manager.requestWhenInUseAuthorization();manager.requestLocation()}}
    @objc func useCurrent(){if let c=map.userLocation.location?.coordinate{select(c);center(c)}else{recenter()}}
    func searchBarSearchButtonClicked(_ searchBar:UISearchBar){
        guard let text=searchBar.text,!text.isEmpty else{return}
        searchBar.resignFirstResponder();search?.cancel()
        let request=MKLocalSearch.Request();request.naturalLanguageQuery=text;request.region=map.region
        let job=MKLocalSearch(request:request);search=job
        job.start{[weak self] response,error in
            guard let self=self,self.search === job else{return}
            let alert=UIAlertController(title:"Search results",message:response?.mapItems.isEmpty == false ? nil : (error?.localizedDescription ?? "No results"),preferredStyle:.alert)
            for item in Array((response?.mapItems ?? []).prefix(6)) {alert.addAction(UIAlertAction(title:item.name ?? "Location",style:.default){_ in self.select(item.placemark.coordinate);self.center(item.placemark.coordinate)})}
            alert.addAction(UIAlertAction(title:"Cancel",style:.cancel));self.present(alert,animated:true)
        }
    }
    @objc func cancel(){let cb=completion;completion=nil;dismiss(animated:true){cb?(nil)}}
    @objc func confirm(){let cb=completion;completion=nil;let c=selected;dismiss(animated:true){cb?(c)}}
}

private func timestampDevices() -> [AVCaptureDevice] {
    AVCaptureDevice.DiscoverySession(deviceTypes:[.builtInWideAngleCamera,.builtInUltraWideCamera,.builtInTelephotoCamera],mediaType:.video,position:.unspecified).devices
}
@objc(TimestampCameraInventory)
class TimestampCameraInventory:CAPPlugin,CAPBridgedPlugin {
    let identifier="TimestampCameraInventory"
    let jsName="CameraCapabilities"
    let pluginMethods:[CAPPluginMethod]=[CAPPluginMethod(name:"scan",returnType:CAPPluginReturnPromise),CAPPluginMethod(name:"invalidate",returnType:CAPPluginReturnPromise)]
    @objc func invalidate(_ call:CAPPluginCall){call.resolve()}
    @objc func scan(_ call:CAPPluginCall){
        let devices=timestampDevices()
        let cameras:[[String:Any]]=devices.map{ d in
            let fov=Double(d.activeFormat.videoFieldOfView)*Double.pi/180
            let equivalent=fov>0 && fov<Double.pi ? 18/tan(fov/2):28.0
            return ["id":d.uniqueID,"facing":d.position == .front ? "user":"environment","focalLengthsMm":[equivalent],"sensorWidthMm":36,"sensorHeightMm":24,"zoomMin":1,"zoomMax":Double(min(3,d.activeFormat.videoMaxZoomFactor)),"flash":d.hasTorch,"physicalIds":[],"afModes":[],"fpsRanges":[],"previewSizes":[],"jpegSizes":[]]
        }
        call.resolve(["schema":1,"scannedAt":Date().timeIntervalSince1970*1000,"cached":false,"publicIds":devices.map{$0.uniqueID},"cameras":cameras,"physical":[],"warnings":[]])
    }
}
@objc(TimestampCamera)
class TimestampCamera:CAPPlugin,CAPBridgedPlugin,AVCaptureVideoDataOutputSampleBufferDelegate,AVCapturePhotoCaptureDelegate {
    let identifier="TimestampCamera"
    let jsName="NativeCamera"
    let pluginMethods:[CAPPluginMethod]=["list","start","stop","layout","snapshot","capture","release","focus","setZoom","setTorch","setExposure","finishGestureCycle","setGestureActive"].map{CAPPluginMethod(name:$0,returnType:CAPPluginReturnPromise)}
    private let queue=DispatchQueue(label:"timestamp.ios.camera")
    private let frames=DispatchQueue(label:"timestamp.ios.frames")
    private let lock=NSLock()
    private let context=CIContext(options:[.cacheIntermediates:false])
    private let preview=AVCaptureVideoPreviewLayer()
    private var host:UIView?
    private var session:AVCaptureSession?
    private var device:AVCaptureDevice?
    private var photoOutput:AVCapturePhotoOutput?
    private var latest:CVPixelBuffer?
    // The frame delegate runs on a separate queue. Identity prevents old frames
    // from a stopped session entering a newly started camera.
    private var currentVideoOutput:AVCaptureVideoDataOutput?
    private var captureCall:CAPPluginCall?
    private var captureID:Int64?
    private var captureAspect:Double=1
    private var captureMirror=false
    private var active=false,latched=false
    private var confidence:Float=0.35
    private var hold=0.3
    private var firstHand:Double?
    private var lastHand=0.0
    private var lastVision=0.0
    private var frameWidth=1080,frameHeight=1920
    private var ownedFiles=Set<String>()
    private let handRequest=VNDetectHumanHandPoseRequest()
    override func load(){
        handRequest.maximumHandCount=2
        NotificationCenter.default.addObserver(self,selector:#selector(background),name:UIApplication.didEnterBackgroundNotification,object:nil)
        NotificationCenter.default.addObserver(self,selector:#selector(runtimeError(_:)),name:AVCaptureSession.runtimeErrorNotification,object:nil)
        NotificationCenter.default.addObserver(self,selector:#selector(interruptionEnded(_:)),name:AVCaptureSession.interruptionEndedNotification,object:nil)
    }
    @objc private func background(){queue.async{self.stopSession()}}
    @objc private func runtimeError(_ note:Notification){
        guard let affected=note.object as? AVCaptureSession else{return}
        let message=(note.userInfo?[AVCaptureSessionErrorKey] as? Error)?.localizedDescription ?? "Camera session error"
        queue.async{
            guard self.session === affected else{return}
            self.stopSession()
            self.notifyListeners("cameraError",data:["message":message])
        }
    }
    @objc private func interruptionEnded(_ note:Notification){
        guard let affected=note.object as? AVCaptureSession else{return}
        queue.async{
            guard self.session === affected else{return}
            if !affected.isRunning{affected.startRunning()}
            if !affected.isRunning{
                self.stopSession()
                self.notifyListeners("cameraError",data:["message":"Camera could not resume"])
            }
        }
    }
    deinit{NotificationCenter.default.removeObserver(self)}
    @objc func list(_ call:CAPPluginCall){call.resolve(["ids":timestampDevices().map{$0.uniqueID}])}
    @objc func start(_ call:CAPPluginCall){
        guard let id=call.getString("id") else{call.reject("No camera");return}
        let begin={ (allowed:Bool) in
            guard allowed else{call.reject("Camera permission denied");return}
            self.queue.async {
                self.stopSession()
                guard let d=timestampDevices().first(where:{$0.uniqueID==id}) else{call.reject("Camera unavailable");return}
                do {
                    let session=AVCaptureSession()
                    let photo=AVCapturePhotoOutput(),video=AVCaptureVideoDataOutput()
                    // Evaluate each output after adding the previous one: some cameras
                    // cannot support all outputs in a given configuration.
                    try {
                        session.beginConfiguration()
                        defer{session.commitConfiguration()}
                        let input=try AVCaptureDeviceInput(device:d)
                        guard session.canAddInput(input) else{throw NSError(domain:"Timestamp",code:1)}
                        session.addInput(input)
                        if session.canSetSessionPreset(.photo){session.sessionPreset = .photo}
                        guard session.canAddOutput(photo) else{throw NSError(domain:"Timestamp",code:2)}
                        session.addOutput(photo)
                        guard session.canAddOutput(video) else{throw NSError(domain:"Timestamp",code:3)}
                        session.addOutput(video)
                        video.alwaysDiscardsLateVideoFrames=true
                        // Bi-planar YUV uses much less memory than BGRA on older iPhones.
                        let formats=video.availableVideoPixelFormatTypes
                        if let format=[kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,kCVPixelFormatType_32BGRA].first(where:{formats.contains($0)}){
                            video.videoSettings=[kCVPixelBufferPixelFormatTypeKey as String:format]
                        }
                        video.setSampleBufferDelegate(self,queue:self.frames)
                        for connection in [photo.connection(with:.video),video.connection(with:.video)].compactMap({$0}){
                            if connection.isVideoOrientationSupported{connection.videoOrientation = .portrait}
                            if connection.isVideoMirroringSupported{connection.automaticallyAdjustsVideoMirroring=false;connection.isVideoMirrored=false}
                        }
                    }()
                    self.session=session;self.device=d;self.photoOutput=photo
                    try self.applyZoom(d,requested:call.getDouble("zoom") ?? 1)
                    let size=CMVideoFormatDescriptionGetDimensions(d.activeFormat.formatDescription)
                    self.lock.lock();self.currentVideoOutput=video;self.latest=nil;self.frameWidth=Int(min(size.width,size.height));self.frameHeight=Int(max(size.width,size.height));self.lock.unlock()
                    // Attach the preview before startRunning; teardown and attachment
                    // are ordered on the same camera queue. No delayed main-queue
                    // block from the previous lens may reattach an old session.
                    let attached=DispatchQueue.main.sync { () -> Bool in
                        guard UIApplication.shared.applicationState != .background,
                              let web=self.bridge?.webView,let parent=web.superview else{return false}
                        let host=self.host ?? UIView(frame:.zero)
                        host.backgroundColor = .black;host.isUserInteractionEnabled=false;host.clipsToBounds=true
                        if host.superview==nil{parent.insertSubview(host,belowSubview:web)}
                        self.host=host;host.isHidden=true;self.preview.session=session;self.preview.videoGravity = .resizeAspectFill
                        if self.preview.superlayer==nil{host.layer.addSublayer(self.preview)}
                        if let c=self.preview.connection {
                            if c.isVideoOrientationSupported{c.videoOrientation = .portrait}
                            if c.isVideoMirroringSupported{c.automaticallyAdjustsVideoMirroring=false;c.isVideoMirrored=d.position == .front}
                        }
                        web.isOpaque=false;web.backgroundColor = .clear;web.scrollView.backgroundColor = .clear
                        return true
                    }
                    guard attached else{self.stopSession();call.reject("Preview host unavailable");return}
                    session.startRunning()
                    self.finishStarting(session,device:d,call:call,deadline:ProcessInfo.processInfo.systemUptime+2.0)
                } catch {self.stopSession();call.reject(error.localizedDescription)}
            }
        }
        switch AVCaptureDevice.authorizationStatus(for:.video){
        case .authorized:begin(true)
        case .notDetermined:AVCaptureDevice.requestAccess(for:.video,completionHandler:begin)
        default:begin(false)
        }
    }
    private func finishStarting(_ expected:AVCaptureSession,device d:AVCaptureDevice,call:CAPPluginCall,deadline:Double){
        guard session === expected else{call.reject("Camera superseded");return}
        lock.lock();let ready=latest != nil;let w=frameWidth,h=frameHeight;lock.unlock()
        if expected.isRunning && ready{
            call.resolve(["width":w,"height":h,"hasTorch":d.hasTorch,"gestureAvailable":true,"zoomMax":Double(min(3,d.activeFormat.videoMaxZoomFactor)),"exposureMin":Int(ceil(d.minExposureTargetBias*3)),"exposureMax":Int(floor(d.maxExposureTargetBias*3)),"exposureStep":1.0/3,"exposureIndex":0])
        }else if ProcessInfo.processInfo.systemUptime>=deadline{
            stopSession();call.reject("Camera did not deliver a frame")
        }else{
            queue.asyncAfter(deadline:.now()+0.05){self.finishStarting(expected,device:d,call:call,deadline:deadline)}
        }
    }
    private func stopSession(){
        lock.lock();let video=currentVideoOutput;currentVideoOutput=nil;latest=nil;active=false;firstHand=nil;latched=false;lock.unlock()
        video?.setSampleBufferDelegate(nil,queue:nil)
        session?.stopRunning()
        // All pending frames belong to the stopped session. Drain before creating
        // another session so two camera buffers do not compete for memory.
        frames.sync{}
        session=nil;device=nil;photoOutput=nil
        captureID=nil
        if let call=captureCall{captureCall=nil;call.reject("Camera stopped")}
        DispatchQueue.main.sync{self.preview.session=nil;self.host?.isHidden=true}
    }
    @objc func stop(_ call:CAPPluginCall){queue.async{self.stopSession();call.resolve()}}
    @objc func layout(_ call:CAPPluginCall){
        DispatchQueue.main.async{
            guard let web=self.bridge?.webView,let parent=web.superview,let host=self.host else{call.resolve();return}
            // iOS layout is in WKWebView CSS points, not physical screen pixels.
            let scale:CGFloat=call.getString("coordinateSpace")=="css" ? 1 : (web.window?.screen.scale ?? UIScreen.main.scale)
            let rect=CGRect(x:CGFloat(call.getDouble("x") ?? 0)/scale,y:CGFloat(call.getDouble("y") ?? 0)/scale,width:CGFloat(call.getDouble("width") ?? 0)/scale,height:CGFloat(call.getDouble("height") ?? 0)/scale)
            guard [rect.origin.x,rect.origin.y,rect.width,rect.height].allSatisfy({$0.isFinite}),rect.width>0,rect.height>0 else{host.isHidden=true;call.resolve();return}
            CATransaction.begin();CATransaction.setDisableActions(true)
            host.frame=web.convert(rect,to:parent);self.preview.frame=host.bounds
            host.isHidden = self.preview.session == nil || !(call.getBool("visible") ?? false)
            CATransaction.commit();call.resolve()
        }
    }
    @objc func focus(_ call:CAPPluginCall){
        DispatchQueue.main.async{
            let point=self.preview.captureDevicePointConverted(fromLayerPoint:CGPoint(x:CGFloat(call.getDouble("x") ?? 0.5)*self.preview.bounds.width,y:CGFloat(call.getDouble("y") ?? 0.5)*self.preview.bounds.height))
            self.queue.async{
                guard let d=self.device else{call.reject("Camera unavailable");return}
                do{try d.lockForConfiguration();defer{d.unlockForConfiguration()}
                    if d.isFocusPointOfInterestSupported && d.isFocusModeSupported(.autoFocus){d.focusPointOfInterest=point;d.focusMode = .autoFocus}
                    if d.isExposurePointOfInterestSupported && d.isExposureModeSupported(.continuousAutoExposure){d.exposurePointOfInterest=point;d.exposureMode = .continuousAutoExposure}
                    call.resolve(["focused":true])
                }catch{call.reject(error.localizedDescription)}
            }
        }
    }
    private func applyZoom(_ device:AVCaptureDevice,requested:Double)throws{
        try device.lockForConfiguration();defer{device.unlockForConfiguration()}
        let lower=device.minAvailableVideoZoomFactor
        let upper=max(lower,min(3,device.maxAvailableVideoZoomFactor))
        let value=requested.isFinite ? CGFloat(requested) : 1
        device.videoZoomFactor=max(lower,min(upper,value))
    }
    @objc func setZoom(_ call:CAPPluginCall){queue.async{guard let d=self.device else{call.reject("Camera unavailable");return};do{try self.applyZoom(d,requested:call.getDouble("zoom") ?? 1);call.resolve()}catch{call.reject(error.localizedDescription)}}}
    @objc func setTorch(_ call:CAPPluginCall){queue.async{guard let d=self.device,d.hasTorch else{call.reject("Torch unavailable");return};do{try d.lockForConfiguration();defer{d.unlockForConfiguration()};let mode:AVCaptureDevice.TorchMode=(call.getBool("on") ?? false) ? .on:.off;guard d.isTorchModeSupported(mode) else{call.reject("Torch unavailable");return};d.torchMode=mode;call.resolve()}catch{call.reject(error.localizedDescription)}}}
    @objc func setExposure(_ call:CAPPluginCall){queue.async{guard let d=self.device else{call.reject("Camera unavailable");return};do{try d.lockForConfiguration();let bias=max(d.minExposureTargetBias,min(d.maxExposureTargetBias,Float(call.getInt("index") ?? 0)/3));d.setExposureTargetBias(bias,completionHandler:nil);d.unlockForConfiguration();call.resolve(["index":Int((bias*3).rounded())])}catch{call.reject(error.localizedDescription)}}}
    private func frameImage()->UIImage?{
        lock.lock();let pixel=latest;lock.unlock()
        guard let pixel=pixel else{return nil}
        let ci=CIImage(cvPixelBuffer:pixel)
        guard let cg=context.createCGImage(ci,from:ci.extent) else{return nil}
        return UIImage(cgImage:cg)
    }
    private func normalized(_ image:UIImage,aspect:Double,mirror:Bool,limit:CGFloat=10000)->UIImage{
        let w=image.size.width,h=image.size.height
        let ratio=CGFloat(aspect)
        let cw=min(w,h*ratio),ch=min(h,w/ratio)
        let scale=min(1,limit/max(cw,ch))
        let size=CGSize(width:max(1,floor(cw*scale)),height:max(1,floor(ch*scale)))
        let format=UIGraphicsImageRendererFormat();format.scale=1;format.opaque=true
        return UIGraphicsImageRenderer(size:size,format:format).image{ renderer in
            if mirror{renderer.cgContext.translateBy(x:size.width,y:0);renderer.cgContext.scaleBy(x:-1,y:1)}
            image.draw(in:CGRect(x:(size.width-w*scale)/2,y:(size.height-h*scale)/2,width:w*scale,height:h*scale))
        }
    }
    @objc func snapshot(_ call:CAPPluginCall){
        queue.async{
            guard let image=self.frameImage() else{call.reject("Preview unavailable");return}
            let small=self.normalized(image,aspect:Double(image.size.width/image.size.height),mirror:self.device?.position == .front,limit:480)
            guard let data=small.jpegData(compressionQuality:0.72) else{call.reject("Snapshot failed");return}
            call.resolve(["dataUrl":"data:image/jpeg;base64,"+data.base64EncodedString()])
        }
    }
    @objc func capture(_ call:CAPPluginCall){
        queue.async{
            guard let output=self.photoOutput,self.session?.isRunning==true,self.session?.isInterrupted==false,self.captureCall==nil else{call.reject("Camera unavailable or busy");return}
            let aspect=call.getDouble("aspect") ?? 1
            guard aspect.isFinite,aspect>0.05,aspect<20 else{call.reject("Invalid aspect");return}
            let mirror=call.getBool("mirror") ?? false
            if call.getBool("instant")==true,let image=self.frameImage(){
                self.saveImage(image,aspect:aspect,mirror:mirror,call:call);return
            }
            guard output.availablePhotoCodecTypes.contains(.jpeg) else{call.reject("JPEG capture unavailable");return}
            self.captureCall=call;self.captureAspect=aspect;self.captureMirror=mirror
            let settings=AVCapturePhotoSettings(format:[AVVideoCodecKey:AVVideoCodecType.jpeg])
            settings.photoQualityPrioritization=output.maxPhotoQualityPrioritization.rawValue >= AVCapturePhotoOutput.QualityPrioritization.balanced.rawValue ? .balanced : .speed
            let id=settings.uniqueID
            self.captureID=id
            output.capturePhoto(with:settings,delegate:self)
            self.queue.asyncAfter(deadline:.now()+15){
                guard self.captureID==id,let pending=self.captureCall else{return}
                self.captureID=nil;self.captureCall=nil;pending.reject("Photo capture timed out")
            }
        }
    }
    func photoOutput(_ output:AVCapturePhotoOutput,didFinishProcessingPhoto photo:AVCapturePhoto,error:Error?){
        queue.async{
            guard self.photoOutput === output,self.captureID==photo.resolvedSettings.uniqueID,let call=self.captureCall else{return}
            self.captureCall=nil;self.captureID=nil
            guard error==nil,let data=photo.fileDataRepresentation(),let image=UIImage(data:data) else{call.reject(error?.localizedDescription ?? "Photo capture failed");return}
            self.saveImage(image,aspect:self.captureAspect,mirror:self.captureMirror,call:call)
        }
    }
    func photoOutput(_ output:AVCapturePhotoOutput,didFinishCaptureFor resolvedSettings:AVCaptureResolvedPhotoSettings,error:Error?){
        guard let error=error else{return}
        queue.async{
            guard self.photoOutput === output,self.captureID==resolvedSettings.uniqueID,let call=self.captureCall else{return}
            self.captureCall=nil;self.captureID=nil;call.reject(error.localizedDescription)
        }
    }
    private func saveImage(_ image:UIImage,aspect:Double,mirror:Bool,call:CAPPluginCall){
        let result=normalized(image,aspect:aspect,mirror:mirror)
        guard let data=result.jpegData(compressionQuality:0.92) else{call.reject("JPEG encode failed");return}
        do{
            // Keep a durable recovery copy until the JS library confirms its transaction.
            // A failed IndexedDB write, app termination, or interrupted bridge must not
            // delete the only copy. Files app can access this folder via file sharing.
            let documents=try FileManager.default.url(for:.documentDirectory,in:.userDomainMask,appropriateFor:nil,create:true)
            let recovery=documents.appendingPathComponent("Timestamp Recovery",isDirectory:true)
            try FileManager.default.createDirectory(at:recovery,withIntermediateDirectories:true,attributes:nil)
            let url=recovery.appendingPathComponent("timestamp-capture-"+UUID().uuidString+".jpg")
            try data.write(to:url,options:.atomic)
            ownedFiles.insert(url.absoluteString)
            call.resolve(["path":url.absoluteString,"width":Int(result.size.width),"height":Int(result.size.height)])
        }catch{call.reject(error.localizedDescription)}
    }
    @objc func release(_ call:CAPPluginCall){queue.async{if let path=call.getString("path"),self.ownedFiles.remove(path) != nil,let url=URL(string:path){try? FileManager.default.removeItem(at:url)};call.resolve()}}
    @objc func setGestureActive(_ call:CAPPluginCall){
        lock.lock()
        active=call.getBool("active") ?? false
        if let c=call.getInt("confidencePercent"){confidence=Float(max(20,min(90,c)))/100}
        if let h=call.getInt("holdMs"){hold=Double(max(200,min(1000,h)))/1000}
        if !active{firstHand=nil}
        let result=active
        lock.unlock();call.resolve(["active":result])
    }
    @objc func finishGestureCycle(_ call:CAPPluginCall){lock.lock();firstHand=nil;lock.unlock();call.resolve()}
    func captureOutput(_ output:AVCaptureOutput,didOutput sampleBuffer:CMSampleBuffer,from connection:AVCaptureConnection){
        guard let pixel=CMSampleBufferGetImageBuffer(sampleBuffer) else{return}
        let now=ProcessInfo.processInfo.systemUptime
        lock.lock()
        guard output === currentVideoOutput else{lock.unlock();return}
        latest=pixel;frameWidth=CVPixelBufferGetWidth(pixel);frameHeight=CVPixelBufferGetHeight(pixel)
        let enabled=active,threshold=confidence,holdTime=hold
        lock.unlock()
        guard enabled,now-lastVision>=0.18 else{return}
        lastVision=now
        do{
            try VNImageRequestHandler(cvPixelBuffer:pixel,orientation:.up,options:[:]).perform([handRequest])
            let observations=handRequest.results ?? []
            var best:(Float,[String:Any])?
            for observation in observations{
                let points=try observation.recognizedPoints(.all)
                guard let wrist=points[.wrist],wrist.confidence>=threshold else{continue}
                let fingers:[(VNHumanHandPoseObservation.JointName,VNHumanHandPoseObservation.JointName)]=[(.indexTip,.indexPIP),(.middleTip,.middlePIP),(.ringTip,.ringPIP),(.littleTip,.littlePIP)]
                var extended=0
                var scores=[wrist.confidence]
                for (tip,joint) in fingers{
                    guard let t=points[tip],let j=points[joint],t.confidence>=threshold,j.confidence>=threshold else{continue}
                    let td=hypot(t.location.x-wrist.location.x,t.location.y-wrist.location.y)
                    let jd=hypot(j.location.x-wrist.location.x,j.location.y-wrist.location.y)
                    if td>jd*1.23{extended+=1}
                    scores.append(min(t.confidence,j.confidence))
                }
                guard extended==4,let score=scores.min() else{continue}
                let positions=points.values.filter{$0.confidence>=threshold}.map{$0.location}
                guard let left=positions.map({$0.x}).min(),let right=positions.map({$0.x}).max(),let bottom=positions.map({$0.y}).min(),let top=positions.map({$0.y}).max(),right-left>0.04,top-bottom>0.04 else{continue}
                let bounds:[String:Any]=["left":left,"right":right,"top":1-top,"bottom":1-bottom,"width":CVPixelBufferGetWidth(pixel),"height":CVPixelBufferGetHeight(pixel)]
                if best==nil || score>best!.0{best=(score,bounds)}
            }
            lock.lock()
            guard active,output === currentVideoOutput else{lock.unlock();return}
            var event:[String:Any]=["state":"ready","gesture":"None","score":0,"elapsedMs":0,"hands":observations.count]
            if let candidate=best{
                if now-lastHand>0.65{firstHand=nil}
                lastHand=now
                if !latched{
                    if firstHand==nil{firstHand=now}
                    let elapsed=now-(firstHand ?? now)
                    let confirmed=elapsed>=holdTime
                    if confirmed{latched=true}
                    event=["state":confirmed ? "confirmed":"confirming","gesture":"Open_Palm","score":candidate.0,"elapsedMs":Int(elapsed*1000),"progress":min(1,elapsed/holdTime),"hands":observations.count,"handId":1,"bounds":candidate.1]
                }
            }else{
                firstHand=nil
                if now-lastHand>0.4{latched=false}
            }
            lock.unlock()
            notifyListeners("gestureStatus",data:event)
        }catch{notifyListeners("gestureStatus",data:["state":"error","gesture":"None","score":0,"elapsedMs":0])}
    }
}
